// The poll's verdicts: a poll whose body is cut off keeps the id pending (a resubmit would bill again), and a wait
// that cuts a poll in flight is a clean Pending on its own timer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startFakeApi, testClientOptions, fakeClock, realBudget } from "./support/fake-api.mjs";

const { IdeogramClient } = await import("../dist/client.js");
const { execute, resume } = await import("../dist/lifecycle.js");
const { operationById } = await import("../dist/spec/operations.js");
const { toolCallBudget } = await import("../dist/budget.js");

/** The wait options of one tool call on a fake clock: the call's 55 s budget runs on the same clock. */
const waitOptions = (clock, waitS, extra = {}) => ({ waitS, clock, budget: toolCallBudget(clock), ...extra });

const op = (id) => operationById(id);
const jsonRequest = (operation, fields) => ({
  op: operation,
  path: {},
  query: {},
  headers: {},
  body: { media: "json", fields, files: [], jsonParts: [] },
  dryRun: false,
});
test("a poll answered 200 whose body is cut off keeps the id as pending with the failure noted (a resubmit would bill again)", async () => {
  const api = await startFakeApi(() => (res) => {
    res.writeHead(200, { "content-type": "application/json", "content-length": "80" });
    res.write('{"generation_id":"gCut","status":"pen'); // the body stops here
    setTimeout(() => res.destroy(), 30);
  });
  try {
    const client = new IdeogramClient(testClientOptions(api.base, { maxRetries: 0 }).options);
    const outcome = await resume(client, "gCut", waitOptions(fakeClock(), 0));
    assert.equal(outcome.kind, "pending", JSON.stringify(outcome));
    assert.equal(outcome.generationId, "gCut");
    assert.match(outcome.note, /could not be read/);
  } finally {
    await api.close();
  }
});

test("a budget bounded by a nearer deadline has a signal of its own that fires at that deadline with its own reason; end() clears it", async () => {
  const { boundedBy, SYSTEM_CLOCK, toolCallBudget, WaitEnded } = await import("../dist/budget.js");
  const call = toolCallBudget(SYSTEM_CLOCK, undefined, 10_000);
  const bounded = boundedBy(call, SYSTEM_CLOCK.now() + 150);
  assert.notEqual(bounded.signal, call.signal);
  assert.equal(bounded.bound, "wait");
  const started = Date.now();
  await new Promise((done) => bounded.signal.addEventListener("abort", done, { once: true }));
  assert.ok(Date.now() - started >= 100 && Date.now() - started < 1_000, `${Date.now() - started} ms`);
  assert.ok(bounded.signal.reason instanceof WaitEnded, "a wait cut, not the call's timeout");
  assert.equal(call.signal.aborted, false, "the call's own signal is untouched");
  assert.equal(boundedBy(call, call.deadline + 1), call, "a later deadline changes nothing");
  const ended = boundedBy(call, SYSTEM_CLOCK.now() + 100);
  ended.end();
  await new Promise((done) => setTimeout(done, 200));
  assert.equal(ended.signal.aborted, false, "end() cleared the wait's timer");
});

test("a poll cut in flight by the WAIT is a clean Pending — no 'last poll failed' note, not the call's timeout (wait 3 s, the poll at 2 s hangs)", async () => {
  const api = await startFakeApi((req) =>
    req.method === "POST" ? { json: { generation_id: "gW", seed: 1 } } : () => {},
  );
  try {
    const client = new IdeogramClient(testClientOptions(api.base, { maxRetries: 0 }).options);
    const { SYSTEM_CLOCK } = await import("../dist/budget.js");
    const started = Date.now();
    const outcome = await execute(client, jsonRequest(op("post_generate_image_v2_ideogram_v3"), { prompt: "x" }), {
      waitS: 3,
      clock: SYSTEM_CLOCK,
      budget: realBudget(30_000),
    });
    assert.equal(outcome.kind, "pending");
    assert.equal(outcome.note, null, "the wait ending during a poll is a normal end, not a poll failure");
    assert.ok(
      Date.now() - started >= 2_900 && Date.now() - started < 4_500,
      `${Date.now() - started} ms: cut at the wait's 3 s, not at the call's 30 s`,
    );
  } finally {
    await api.close();
  }
});

// The class counts of the one classification rule (src/spec/classify.ts) over the committed snapshot: a snapshot
// update that moves an operation between classes stops here for a decision (CONTRIBUTING.md, "A snapshot update").
import assert from "node:assert/strict";
import { test } from "node:test";

const { classify, OPERATION_CLASSES, operationKey } = await import("../dist/spec/classify.js");
const { SPEC_OPERATIONS, SPEC_DOCUMENT_SECURITY } = await import("../dist/generated/operations.gen.js");

const classOf = (op) => classify(op, SPEC_DOCUMENT_SECURITY);
const keysOf = (cls) => SPEC_OPERATIONS.filter((op) => classOf(op) === cls).map(operationKey);

test("the snapshot's 239 operations fall into the six classes with the counts the rule gives", () => {
  assert.equal(SPEC_OPERATIONS.length, 239);
  const counts = Object.fromEntries(OPERATION_CLASSES.map((cls) => [cls, keysOf(cls).length]));
  assert.deepEqual(counts, {
    documented: 115,
    spec_only: 17,
    v1_only: 39,
    legacy: 32,
    internal: 4,
    bearer_only: 32,
  });
});

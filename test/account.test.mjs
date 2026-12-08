// The account verdicts the golden session does not reach: the default usage range stays inside the API's span at
// 1h, and spend is summed as decimals, never through floats.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startFakeApi, testContext, tool } from "./support/fake-api.mjs";

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

const dir = await mkdtemp(join(tmpdir(), "ideogram-account-"));
after(() => rm(dir, { recursive: true, force: true }));

async function call(name, args, handler) {
  const api = await startFakeApi((req, n) => handler(req, n, api));
  try {
    const ctx = await testContext(api.base, join(dir, `out-${Math.random().toString(16).slice(2)}`));
    const result = await (await tool(name)).handler(ctx, args);
    return { result, requests: api.requests, ctx };
  } finally {
    await api.close();
  }
}

const usage = {
  buckets: [
    {
      start_time: "2026-10-03T00:00:00Z",
      end_time: "2026-10-04T00:00:00Z",
      line_items: [
        {
          product: "ideogram_v3_generation",
          description: "Ideogram 3.0 generation",
          endpoint: "/v2/image/generate/ideogram-3",
          cost_total: "0.120000",
          currency_code: "USD",
          source: "api",
          billed_units: { unit: "image", quantity: "2", unit_price: "0.060000" },
          api_key: { id: "k1", redacted_key: "ideo••••" },
        },
        {
          product: "api_remove_background",
          description: "Background removal",
          endpoint: "/v2/image/remove-background/ideogram-1",
          cost_total: "0.010000",
          currency_code: "USD",
          source: "api",
          billed_units: { unit: "image", quantity: "1", unit_price: "0.010000" },
        },
      ],
    },
    { start_time: "2026-10-04T00:00:00Z", end_time: "2026-10-05T00:00:00Z", line_items: [] },
    {
      start_time: "2026-10-05T00:00:00Z",
      end_time: "2026-10-06T00:00:00Z",
      line_items: [
        {
          product: "ideogram_v3_generation",
          description: "Ideogram 3.0 generation",
          endpoint: "/v2/image/generate/ideogram-3",
          cost_total: "0.060000",
          currency_code: "USD",
          source: "app",
          user_email: "a@b.c",
          billed_units: { unit: "image", quantity: "1", unit_price: "0.060000" },
        },
      ],
    },
  ],
};

test("ideogram_usage: the default range is the last 7 days from midnight UTC by day (24 hours from the hour at 1h); the query carries what is given, arrays repeated", async () => {
  const { requests } = await call("ideogram_usage", {}, () => ({ json: usage })); // the fake clock's now is the epoch
  const url = new URL(requests[0].url, "http://x");
  assert.equal(url.pathname, "/v2/account/usage");
  assert.equal(url.searchParams.get("start_time"), "1969-12-25T00:00:00Z");
  assert.equal(url.searchParams.has("bucket_width"), false);
  assert.equal(
    url.searchParams.get("end_time"),
    "1970-01-01T00:00:00Z",
    "the end is always sent: the span the tool checked is the span the API sees",
  );
  const hourly = await call("ideogram_usage", { bucket_width: "1h" }, () => ({ json: usage }));
  assert.equal(
    new URL(hourly.requests[0].url, "http://x").searchParams.get("start_time"),
    "1969-12-31T00:00:00Z",
    "24 hours before the epoch, on the hour",
  );
  const ended = await call("ideogram_usage", { end_time: "2026-10-08T12:30:00Z" }, () => ({ json: usage }));
  assert.equal(
    new URL(ended.requests[0].url, "http://x").searchParams.get("start_time"),
    "2026-10-01T00:00:00Z",
    "7 days before the given end",
  );
  const given = await call(
    "ideogram_usage",
    {
      start_time: "2026-10-01T00:00:00Z",
      end_time: "2026-10-08T00:00:00Z",
      bucket_width: "1h",
      sources: ["api", "app"],
    },
    () => ({ json: usage }),
  );
  const q = new URL(given.requests[0].url, "http://x").searchParams;
  assert.deepEqual(
    [q.get("start_time"), q.get("end_time"), q.get("bucket_width"), q.getAll("sources")],
    ["2026-10-01T00:00:00Z", "2026-10-08T00:00:00Z", "1h", ["api", "app"]],
  );
});

test("decimal sums never go through floats: 0.1 + 0.2 is 0.3, nine places kept, a non-decimal is null", async () => {
  const { decimalUnits, unitsText } = await import("../dist/tools/account.js");
  assert.equal(unitsText(decimalUnits("0.1") + decimalUnits("0.2")), "0.3");
  assert.equal(unitsText(decimalUnits("1.000000001") + decimalUnits("2")), "3.000000001");
  assert.equal(unitsText(decimalUnits("-0.5") + decimalUnits("0.25")), "-0.25");
  assert.equal(unitsText(decimalUnits("12")), "12");
  for (const whole of ["10", "20", "100", "1000"])
    assert.equal(unitsText(decimalUnits(whole)), whole, "trailing zeros of the integer part stay");
  for (const bad of ["1e3", "+1", "1.0000000001", ""]) assert.equal(decimalUnits(bad), null, bad);
});

// docs/API-REFERENCE.md is generated from Operation[] (scripts/api-reference.mjs): the committed file must be exactly
// what the snapshot renders, so a hand edit or a stale file fails here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const { render } = await import("../scripts/api-reference.mjs");

test("the committed API reference is what the snapshot renders", async () => {
  const committed = readFileSync(new URL("../docs/API-REFERENCE.md", import.meta.url), "utf8");
  assert.equal(committed, await render(), "run: npm run build && node scripts/api-reference.mjs");
});

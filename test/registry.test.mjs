// The model registry against the snapshot: the hand-kept newest table names documented models only and every /v2
// model path carries its model id — a snapshot update that breaks either stops here for a decision (CONTRIBUTING.md,
// "A snapshot update").
import assert from "node:assert/strict";
import { test } from "node:test";

const { registryProblems } = await import("../dist/registry.js");

test("the registry and the newest table agree with the snapshot", () => {
  assert.deepEqual(registryProblems(), []);
});

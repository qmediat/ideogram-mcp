// The golden of scripts/ci-scope.mjs: its real command on the changed files of this repository's merged pull requests
// (test/ci-scope/merged-prs.txt, three synthetic blocks: a path no rule names, a deleted test file, a docs-only
// change; then one block per fixed case) and once with no base; the whole output is compared with
// test/ci-scope/scope.approved.txt.
// Approve a change: `node --test --test-update-snapshots test/ci-scope.test.mjs`, then read the approved file's diff.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCRIPT = join(ROOT, "scripts/ci-scope.mjs");
const DATA = new URL("./ci-scope/merged-prs.txt", import.meta.url);
const APPROVED = fileURLToPath(new URL("./ci-scope/scope.approved.txt", import.meta.url));

/**
 * @param {string[]} args
 * @returns {string} the run's exit code, stdout and stderr
 */
function run(args) {
  const env = { ...process.env };
  delete env.IDEOGRAM_API_KEY;
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: "utf8", env });
  return `exit ${result.status}\n${result.stdout}${result.stderr}`;
}

test("ci-scope answers every recorded change as the approved file says", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ci-scope-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const blocks = readFileSync(DATA, "utf8")
    .split(/\n\s*\n/)
    .filter((block) => block.trim());
  const parts = blocks.map((block) => {
    const [header, ...paths] = block.trim().split("\n");
    const files = join(dir, "files.txt");
    writeFileSync(files, `${paths.join("\n")}\n`);
    return `${header}\n${run(["--files", files])}`;
  });
  parts.push(`# no base\n${run([])}`);
  t.assert.fileSnapshot(parts.join("\n"), APPROVED, { serializers: [(value) => value] });
});

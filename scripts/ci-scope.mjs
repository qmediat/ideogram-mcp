#!/usr/bin/env node
// @ts-check
// What a change asks CI to run. `node scripts/ci-scope.mjs [--base <commit>] [--files <file>]` prints three GitHub
// output lines on stdout — `tests=<all | test files, space-separated, sorted | empty>`, `spec=<true|false>`,
// `audit=<true|false>` — and on stderr one line per changed path: the path, what it asks, why.
// The changed paths: `--files` (one per line), else `git diff --name-only <base> HEAD` (the two trees, so a push that
// rolls back names what it undoes); no `--base`, or a base the
// checkout does not hold, asks for everything. Per path, the first tests rule that applies answers:
// CI's own workflow and this script → all; a test file → itself (nothing when deleted); another file under test/ → the
// test files naming its basename or its first folder under test/ (none → all); a lint-only file → nothing; another
// .github/ file → nothing; a document → the test files naming its basename or, inside a folder, its first folder (a
// test may read the folder whole); anything else → all (the suite tests one program).
// `spec` is asked by the specification, the generated code, its generator and the generator's inputs (src/spec/, which
// openapi-ts.config.ts imports; package.json, which defines spec:check); `audit` by the lockfiles' manifests.
// The answers are unioned over the paths (`all` wins over a list). Exit 0; 2 on a usage error or when git fails for a
// base the checkout holds.
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

import { isProgram } from "./is-program.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CI_SELF = new Set([".github/workflows/ci.yml", "scripts/ci-scope.mjs", "scripts/is-program.mjs"]);
const TEST_FILE = /^test\/[A-Za-z0-9._-]+\.test\.mjs$/;
const LINT_ONLY = new Set([
  "eslint.config.mjs",
  "eslint-suppressions.json",
  ".prettierrc.json",
  ".prettierignore",
  ".jscpd.json",
  "jscpd-baseline.json",
  ".gitattributes",
  ".gitignore",
  ".git-blame-ignore-revs",
]);
const DOCUMENTS = new Set(["LICENSE", "server.json"]);
const SPEC_PREFIXES = ["spec/", "src/generated/", "src/spec/", "scripts/spec"];
const SPEC_FILES = new Set(["openapi-ts.config.ts", "package.json", ...CI_SELF]);
const AUDITED = new Set([
  "package.json",
  "package-lock.json",
  "scripts/spec-gen/package.json",
  "scripts/spec-gen/package-lock.json",
  ...CI_SELF,
]);

/**
 * @typedef {"all" | string[]} Tests the whole suite, or these test files
 * @typedef {Map<string, string>} TestFiles each test file the working tree holds (`test/<name>.test.mjs`) → its text
 * @typedef {{ tests: Tests, spec: boolean, audit: boolean, why: string }} Scope what one changed path asks
 * @typedef {{ tests: Tests, spec: boolean, audit: boolean, lines: string[] }} Decision what the change asks, and why
 * @typedef {{ applies: (path: string) => boolean, tests: (path: string, files: TestFiles) => Tests, why: string }} TestRule
 * @typedef {{ base?: string, files?: string }} Options
 */

/**
 * @param {TestFiles} files
 * @param {string[]} needles
 * @returns {string[]} the test files whose text names any of the needles
 */
function naming(files, needles) {
  return [...files].filter(([, text]) => needles.some((needle) => text.includes(needle))).map(([name]) => name);
}

/**
 * @param {string} relative a path relative to the folder that holds it (test/ for a helper, the root for a document)
 * @returns {string[]} its basename and, when it lies inside a folder, that first folder with a slash
 */
function needlesOf(relative) {
  const parts = relative.split("/");
  return parts.length > 1 ? [basename(relative), `${parts[0]}/`] : [basename(relative)];
}

/**
 * @param {string} path a file under test/ that is not a test file
 * @param {TestFiles} files
 * @returns {Tests} the test files naming its basename or its first folder under test/, else all
 */
function helperTests(path, files) {
  const found = naming(files, needlesOf(path.slice("test/".length)));
  return found.length > 0 ? found : "all";
}

/** @param {string} path */
const isDocument = (path) => path.endsWith(".md") || path.startsWith("docs/") || DOCUMENTS.has(path);

/** @type {TestRule[]} the first rule that applies answers */
const TEST_RULES = [
  { applies: (path) => CI_SELF.has(path), tests: () => "all", why: "it decides how CI runs" },
  {
    applies: (path) => TEST_FILE.test(path),
    tests: (path, files) => (files.has(path) ? [path] : []),
    why: "a test file: itself, nothing when deleted",
  },
  {
    applies: (path) => path.startsWith("test/"),
    tests: helperTests,
    why: "a test helper or data: the test files naming it, else all",
  },
  {
    applies: (path) => LINT_ONLY.has(path) || path.startsWith("lint/"),
    tests: () => [],
    why: "lint runs on every change",
  },
  { applies: (path) => path.startsWith(".github/"), tests: () => [], why: "its own workflow" },
  {
    applies: isDocument,
    tests: (path, files) => naming(files, needlesOf(path)),
    why: "a document: the test files naming it",
  },
  { applies: () => true, tests: () => "all", why: "the suite tests one program: the build" },
];

/**
 * @param {string} path a changed path, relative to the repository root
 * @param {TestFiles} files
 * @returns {Scope}
 */
function scopeOfPath(path, files) {
  const rule = /** @type {TestRule} */ (TEST_RULES.find((candidate) => candidate.applies(path)));
  return {
    tests: rule.tests(path, files),
    spec: SPEC_FILES.has(path) || SPEC_PREFIXES.some((prefix) => path.startsWith(prefix)),
    audit: AUDITED.has(path),
    why: rule.why,
  };
}

/**
 * @param {Tests} a
 * @param {Tests} b
 * @returns {Tests}
 */
function unionTests(a, b) {
  if (a === "all" || b === "all") return "all";
  return [...new Set([...a, ...b])].sort();
}

/**
 * @param {{ tests: Tests, spec: boolean, audit: boolean }} scope
 * @returns {string[]} the three GitHub output lines
 */
function outputLines(scope) {
  const tests = scope.tests === "all" ? "all" : scope.tests.join(" ");
  return [`tests=${tests}`, `spec=${scope.spec}`, `audit=${scope.audit}`];
}

/**
 * @param {string[]} paths the changed paths
 * @param {TestFiles} files
 * @returns {Decision} the union of what each path asks, with one line per path
 */
export function scopeOf(paths, files) {
  /** @type {Decision} */
  const decision = { tests: [], spec: false, audit: false, lines: [] };
  for (const path of paths) {
    const scope = scopeOfPath(path, files);
    decision.tests = unionTests(decision.tests, scope.tests);
    decision.spec ||= scope.spec;
    decision.audit ||= scope.audit;
    decision.lines.push(`${path}: ${outputLines(scope).join(" ")} (${scope.why})`);
  }
  if (paths.length === 0) decision.lines.push("no changed path");
  return decision;
}

/**
 * @param {string} why
 * @returns {Decision} everything
 */
const everything = (why) => ({ tests: "all", spec: true, audit: true, lines: [`everything: ${why}`] });

/** @returns {TestFiles} the test files the working tree holds */
function readTestFiles() {
  const names = readdirSync(join(ROOT, "test")).map((name) => `test/${name}`);
  return new Map(
    names.filter((name) => TEST_FILE.test(name)).map((name) => [name, readFileSync(join(ROOT, name), "utf8")]),
  );
}

/**
 * @param {string} base
 * @returns {string[] | null} the paths changed since the base, or null when the checkout does not hold it
 */
function changedSince(base) {
  const held = spawnSync("git", ["cat-file", "-e", `${base}^{commit}`], { cwd: ROOT, stdio: "ignore" });
  if (held.error) throw held.error;
  if (held.status !== 0) return null;
  const out = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", base, "HEAD"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split("\0").filter(Boolean);
}

/**
 * @param {string[]} argv
 * @returns {Options}
 */
function parseArgs(argv) {
  /** @type {Options} */
  const options = {};
  for (let at = 0; at < argv.length; at += 2) {
    const [flag, value] = [argv[at], argv[at + 1]];
    if (flag !== "--base" && flag !== "--files") throw new Error(`unknown argument ${flag}`);
    if (!value || value.startsWith("-")) throw new Error(`${flag} needs a value`);
    options[flag === "--base" ? "base" : "files"] = value;
  }
  return options;
}

/**
 * @param {Options} options
 * @returns {Decision}
 */
function decide(options) {
  if (options.files !== undefined) {
    const paths = readFileSync(options.files, "utf8")
      .split("\n")
      .map((line) => line.trim());
    return scopeOf(paths.filter(Boolean), readTestFiles());
  }
  if (options.base === undefined) return everything("no --base (a scheduled or manual run)");
  const paths = changedSince(options.base);
  if (paths === null) return everything(`the checkout does not hold the base ${options.base}`);
  return scopeOf(paths, readTestFiles());
}

/**
 * @param {string[]} argv
 * @returns {number} the exit code
 */
export function main(argv) {
  const decision = decide(parseArgs(argv));
  for (const line of decision.lines) console.error(line);
  console.log(outputLines(decision).join("\n"));
  return 0;
}

if (isProgram(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`ci-scope: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 2;
  }
}

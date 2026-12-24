# SYSTEMIC conventions — `qmediat/ideogram-mcp`

> The catalogue of this repository's cross-cutting rules: one §N per convention, the one definition each surface
> reads, and what enforces it. Present tense, current rules only; history lives in `CHANGELOG.md` and the PR bodies.

## §1 — Code structure: the preset, the baselines, the exemplars (2026-10-11)

**Rule 1 — the one definition.** `lint/structure.mjs` and `lint/baseline-ratchet.mjs` are copies of shared presets,
byte for byte (they are edited where the presets are kept, never here). `npm run lint` runs ESLint with
`...structure()` — complexity ≤ 10, nesting ≤ 3, ≤ 40 lines per function outside tests, a reason on every disable
directive, no `assert.throws(fn)` / `assert.rejects(p)` without the expected error — over the TypeScript (parsed by
Babel: TypeScript 7 ships no JavaScript API for typescript-eslint) and the test and script modules; jscpd counts
repeats of ≥ 10 lines over `src`, `test` and `scripts`; the ratchet holds the lines each file has in a repeat to `jscpd-baseline.json` (more is
a new repeat, fewer asks for `node lint/baseline-ratchet.mjs --write-duplicates .jscpd-report/jscpd-report.json`) and
refuses any baseline that grew against the base branch (CI checks out with `fetch-depth: 0`). `npm run lint` runs
ESLint before jscpd on purpose: jscpd reads a file it cannot parse as one with no repeat (no warning, exit 0), so the
parse errors ESLint reports first are what keeps a broken file from passing the duplicate gate. Named exclusions:
`src/generated/**` is held by its generator's check (`npm run spec:check`); `scripts/spec-gen/**` is the generator's
own package (its own `package.json`, run from `npm run spec:generate`), outside ESLint and jscpd; Babel parses with
its TypeScript plugin alone, so a decorator or an `accessor` field is a parse error (loud — the code uses neither).

**Formatting.** Prettier (pinned in `package.json`; `.prettierrc.json`: printWidth 120, its defaults otherwise —
double quotes, semicolons, trailing commas: the style the code had) formats every `*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}`
file (the one glob: the `fmt` script); `npm run format` rewrites; `npm run lint` starts with `npm run format:check`,
so CI's lint step checks it. Excluded (`.prettierignore`): the vendored presets of Rule 1, whatever ESLint ignores
(the same list: `src/generated/`, which CI regenerates and compares, and `scripts/spec-gen/`). `.gitattributes` keeps
every text file LF. Prose, JSON and YAML are not formatted by it. `.git-blame-ignore-revs` names the one-time
reformat's commits for `git blame`.

**The exemplars** — read before writing, not the nearest file:

| layer | file |
|---|---|
| module | `src/wire.ts` |
| golden scenario | `test/golden.test.mjs` (its steps: `test/golden/scenario.json`) |
| verdict test | `test/client.test.mjs` |
| test helper | `test/support/fake-api.mjs` |

**Rule 2 — the baselines at adoption.** `eslint-suppressions.json`: 27 functions over the complexity of 10 in 14
files; duplicates: 23 lines in 2 files (one repeat, both sides counted). A baseline only shrinks: a function a PR changes leaves it in that PR, the
rest of a touched file in the next PR; after a rebase a conflicting `eslint-suppressions.json` is regenerated (the
base's file, then `npx eslint --prune-suppressions`) and a conflicting `jscpd-baseline.json` re-recorded (the base's file, then `--write-duplicates`), never merged by hand; the ratchet refuses whatever grew. A jscpd version bump can move the measured lines: that PR re-records the baseline with `--write-duplicates`, reviewed like a baseline cleanup.

`npm run lint` takes no arguments: ESLint's own flags (`--fix`, a file list) go to `npx eslint`. A suppression is a count per file and rule: a new violation of a rule in a file that already has suppressed ones
passes while another is fixed in the same PR — the count is the only guard there, so the self-review reads the
touched functions. `eslint-suppressions.json` is marked `linguist-generated` (a review packet carries it as data,
last): the ratchet holds it after adoption, and the adoption PR names its counts.

**Enforcement.** The CI job runs `npm run lint` (`npm run format:check` first) on every event: a pull request and a
push to main on Node 22, the weekly and the manual run on Node 22 and 24 (§2).

## §2 — Tests: one golden scenario contains the rest (2026-12-08)

**Rule — what is written.** If something important is tested, everything less important is already inside that test.

| what | it is | how many |
|---|---|---|
| golden scenario | `test/golden.test.mjs`: one MCP session against the real server (`createServer`, driven by the SDK's own client) on the fake API, every answer the provider's own response example (from `spec/openapi.json`, or recorded in the scenario from the snapshot of 2026-10-07 where the published files no longer carry one); the whole transcript — each MCP call, every API request it caused with its body, the answer used, the MCP response, the files written — compared with `test/golden/session.approved.txt`; it also holds tools/list within the schema budget (144 KB) | one |
| recorded case | a fixed P0/P1: one more step in `test/golden/scenario.json` and its approved lines, red on the code before the fix | one per fixed P0/P1 |
| verdict | a verdict the code gives without a person, its refusing side included, about money (what is quoted or charged; a request that creates work is sent again only when it never left the machine or got a 429), stored data (what is written to the output directory), publication (`private`; what a release may carry: `check:supports`, `check:addresses`, the API reference) or auth and security (where the API key goes, the download and remote-input guards, webhook signatures) | each such verdict |

Besides these: `test/smoke.test.mjs` (the stdio entry point and its refusal to start without a key — the one path the
golden cannot run), `test/live-dry-run.test.mjs` (the funded key's price run, skipped without one), the checks a
specification snapshot update stops on (the class counts, the registry, the anchored prose rules), the reproductions
of fixed P0/P1 findings and the tests a red CI run caught.

**Not written:** a test per behaviour, of wording or formatting, of argument parsing, of a helper's corner case the
golden reaches. **Nothing accrues:** a pull request adds no net test lines — a new step of the scenario (data) is the
exception, and a test a new step contains is deleted in the same pull request. A change to the approved file or to a
verdict test is named in the pull request body with its reason (the approved file's diff is the evidence); editing an
expectation to make a test green is a defect. A test that breaks on a right change is deleted, unless it is the
golden, a recorded case or a verdict, which is repaired and named.

**Where they run.** Before a commit: `npm run typecheck`, `npm run lint` and the golden (`npm run build && node --test
test/golden.test.mjs`), plus the reproduction of a P0/P1 the change fixes. The suite runs in CI (`.github/workflows/ci.yml`): a pull request
and a push to main on Node 22 — the lowest version `engines` allows — and only what the change reaches, by
`scripts/ci-scope.mjs` (a test file → itself; a helper or data under `test/` → the test files naming it, else all; a
document → the test files naming it or its folder; a lint-only file or another workflow → none; code and any path no
rule names → the whole suite; the generator's inputs ask the generated-code check, the lockfiles and their manifests
the two audits); lint, typecheck, `check:supports` and `check:addresses` on every event; weekly and by hand
(`workflow_dispatch`) Node 22 and 24, everything. `test/ci-scope.test.mjs` is the script's golden: its real command on
the changed files of the repository's merged pull requests.

**Approving.** `node --test --test-update-snapshots test/golden.test.mjs` (after `npm run build`) rewrites the approved
file; its diff is read line by line before it is committed — it is the approved behaviour.

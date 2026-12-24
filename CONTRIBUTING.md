# Contributing to ideogram-mcp

Thank you for your interest in contributing! This is an open-source project by [Quantum Media Technologies](https://www.qmediat.io)

## Architecture Principles

- **Zero axios** — use Node.js native `fetch`
- **Zod v4** — input schemas and response validation use `zod/v4`; request and response schemas are generated from the specification (`src/generated/`, never edited by hand)
- **MCP SDK** — `@modelcontextprotocol/sdk` with `registerTool()` API
- **Security first** — see [SECURITY.md](./SECURITY.md) for the full model
- **Minimal dependencies** — 2 runtime deps only, no exceptions without discussion

## Development Setup

```bash
git clone https://github.com/qmediat/ideogram-mcp.git
cd ideogram-mcp
npm install
npm run build
npm run typecheck
npm run lint        # structure rules, repeated blocks, the baseline ratchet (docs/SYSTEMIC.md §1)
npm run format      # Prettier (npm run lint checks it)
node --test test/golden.test.mjs  # after the build: the golden scenario, one MCP session against a fake API (no key, no network)
npm test            # builds, then the whole suite (CI runs what a pull request's change reaches, everything weekly); with IDEOGRAM_API_KEY set, the live dry-run suite runs too (below)
npm run check:supports  # README "Supports", server.json and package-lock.json name the package version
npm run check:addresses # every address-shaped text in an allowed domain, or on the per-file allowlist
```

The specification snapshot drives the code: `npm ci --prefix scripts/spec-gen && npm run spec:generate` regenerates
`src/generated/` (CI checks it with `npm run spec:check` on a change that reaches the generator, and weekly), `npm run docs:api` the API reference, `npm run spec:pull`
compares the live specification with the snapshot. These scripts need Node.js 22.18 or newer (type stripping), and so
does `npm run lint` (its Babel 8 parser: 22.18+ or 24.11+).
With `IDEOGRAM_API_KEY` set, `test/live-dry-run.test.mjs` quotes every curated model at no cost and writes the prices
to `docs/PRICES-<date>.md` (link the new file from `docs/PRICES.md`).

Run locally:

```bash
IDEOGRAM_API_KEY=your-key node dist/index.js
```

The project compiles with TypeScript 7 (the native compiler). Its npm package ships only `tsc` — no `tsserver` —
so an editor set to use the workspace TypeScript version cannot load it from `node_modules`; keep the editor's
bundled TypeScript.

## Code Style

- TypeScript strict mode
- ES Modules (`"type": "module"`)
- `as const` for literal types in MCP responses
- Explicit error handling — no untyped `catch` blocks
- `npm run lint` before a pull request: the structure rules (function length, complexity, nesting, a reason on every
  disable directive, no bare `assert.throws(fn)`), repeated blocks and the baseline ratchet — `docs/SYSTEMIC.md` §1,
  with the files new code follows
- `npm run format` before a commit (Prettier; `npm run lint` checks it)

## Adding a New Tool

The specification decides the fields; the code decides the behaviour (`docs/adr/0001-openapi-snapshot-as-the-source-of-truth.md`).

1. A model family: add a `FamilyToolSpec` to `src/tools/curated.ts` (name, family, default model, our own description);
   its models and their fields come from the registry and the generated schemas, its checks from `src/tools/family.ts`.
2. Mark the family's operations `curated` in `src/spec/support.ts`; a rule the specification states only in prose goes
   to `src/spec/overlay.ts` with the phrase that states it.
3. Anything else: a `ToolDefinition` in `src/tools/`, registered in `toolDefinitions()` in `src/server.ts`.
4. The new tool's step in the golden scenario (`test/golden/scenario.json`): its call, the provider's example it is
   answered with; approve it with `npm run build && node --test --test-update-snapshots test/golden.test.mjs` after
   reading the new lines of `test/golden/session.approved.txt` (the golden also holds tools/list within the 144 KB
   schema budget). A test function only for a verdict — money, stored data, publication, auth and security
   ([docs/SYSTEMIC.md §2](./docs/SYSTEMIC.md)).
5. `npm run docs:api` regenerates `docs/API-REFERENCE.md`.

A snapshot update: `node scripts/spec-pull.mjs --probe --write` (both published files, fetched; an unlisted operation
that answers 404 without a key is removed) or, from downloaded copies and without the network,
`node scripts/spec-import.mjs <YYYY-MM-DD> v1=<file> v2=<file>`; then `npm ci --prefix scripts/spec-gen && npm run
spec:generate`, read the diff of `src/generated/`, then `npm test` (the golden's transcript, the class counts, the
registry and the anchored rules say what needs a decision). What the published files no longer list is kept and marked
unlisted ([ADR-0002](./docs/adr/0002-two-published-files-and-the-unlisted-operations.md)); a published defect is
corrected by a named rule in `scripts/spec-corrections.mjs`.

## Pull Requests

- One feature/fix per PR
- No net test lines: a fixed bug is one more step of the golden scenario; a changed approved transcript or verdict
  test is named in the description with its reason ([docs/SYSTEMIC.md §2](./docs/SYSTEMIC.md))
- Include a clear description of what changed and why
- All PRs go through code review before merge
- Ensure `npm run build` passes with zero errors

## Releases

- A release updates the README's `## Supports · version X.Y.Z` heading (and the list under it), `server.json`
  (`version` and every `packages[].version`) and the root of `package-lock.json` to the new version;
  `npm run check:supports` fails in CI and in the release workflow while one of them differs or is missing; the
  release workflow also runs `npm run check:addresses`: every address-shaped text in a tracked file is in an allowed
  domain or its subdomain, or a file that must show other address-shaped text (a git remote with a user, an image name
  with a scale suffix) adds an exact (file, address) entry to `REPOSITORY_ADDRESSES` in `scripts/check-addresses.mjs`.

## Security

If you find a security vulnerability, please report it privately — see [SECURITY.md](./SECURITY.md).

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE).

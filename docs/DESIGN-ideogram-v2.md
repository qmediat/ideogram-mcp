# DESIGN — `@qmediat.io/ideogram-mcp` 2.x: the whole Ideogram platform, one API, delivered by family

Status: proposed, revised after the consult (step 0 not started) · Date: 2026-10-07 · Owner: qmt · Decision: operator GO on the RAR of 2026-10-07
("D — a core generated from the OpenAPI snapshot, curated tools per family, a raw validated call from day one; one
release per finished family") · Consult: architecture pass before the first line of code (section 12).

## 1. Why

Ideogram is a platform, not one model. Its v2 API (`https://api.ideogram.ai/v2/`, the default documentation index since
2026) sells, through ONE `Api-Key` and ONE prepaid credit balance, Ideogram 4.5 / 4.0 / 3.0 / 2a / 2.0 and other vendors'
models (GPT Image 2.5 Flare and Sunburst, GPT Image 2, Nano Banana Pro and 2, Z-Image, P-Image, Topaz upscalers, Kling v3,
MiniMax H3, Seedance 2.5 and 2.0), plus commercial tools (ad localizer / resizer / variations, colorways, ghost mannequin,
material swap, model pose variants, sketch to render), signed webhooks, `dry_run` price quotes and an account usage API.
Version 1.2.1 of this server exposes 7 tools on the v1 API: Ideogram 3.0 everywhere, 4.0 only for `generate`, no quote, no
cost, no async, no video, no account. The operator's reading (2026-10-07): every model the platform sells through its key
is native for our users; the goal is full coverage, shipped feature by feature — this is one of the company's flagship
open-source packages, so the standard is Invariant #14 (typed boundaries, small units, tests, lint) from the first line.

### The facts the design rests on (read 2026-10-07)

- **The specification exists and is complete**: `https://api.ideogram.ai/openapi.json` (the two URLs the docs index names
  are 404). OpenAPI 3.0.2, 1 109 860 bytes, **200 operations, 486 schemas**, security `ApiKeyAuth` (`Api-Key` header) and
  `BearerAuth` (JWT, the web app). Snapshot of 2026-10-07: sha256 `919a744eb885e9fb…` (kept at
  `~/.claude/state/ideogram-spec/openapi-2026-10-07.json` until this PR commits it as `spec/openapi.json`).
- **The documented surface is 66 of the 200** (`https://developer.ideogram.ai/v2/llms.txt`): every documented path is in
  the spec. The other 134: 20 undocumented v2 operations (reframe `auto`/`bria-expand`/`gpt-image-2-5-flare`/
  `nano-banana-pro`, tools `living-image`, `product-360-video`, `packshots`, `vectorizer`, `text-layerizer`, `model-swap`,
  `swap-product`, `sole-swap`, `skechers-style-editor`, `swan-s-logo-design`/`-install`, workflows `lookbook`,
  `precise-masked-edit`, `virtual-try-on`, video edit `seedance-2`, `GET /v2/assets/reference-usage`), 73 v1 and
  unversioned operations — by the shipped rule 41 `v1_only` (capabilities v2 lacks: custom-model training `/v1/ideogram-v{3,4}/train-model[-advanced]`, `/v1/ideogram-v4/
  magic-prompt`, `/v1/layerize-logos`, `/v1/snap-mask`, `/v1/provenance/verify`, `/v1/ideogram-v45/generate`, Flux 2 Klein,
  Ernie, 4.0 cfg-distilled / fp8 / stable, generate-design, graphic, try-on, image-to-image, the training datasets and
  models) and 32 `legacy` (`/generate`, `/edit`, `/describe`, `/v1/ideogram-v3/*`…: paths whose capability v2 covers;
  the first reading by URL age, 58 + 15, is superseded by the rule in `src/spec/classify.ts`) —, 9 internal (`/manage/*` web-app and organization administration, `/mini-apps/*`,
  `/internal-testing`, `/internal/batch`) and 32 Bearer-only (organization, billing portal, subscriptions).
- **Every v2 generation operation has the same envelope**: `multipart/form-data` or `application/json` body; `dry_run`
  query parameter ("validated and priced but not run: nothing is generated, stored, or billed" — the response is a
  `PriceQuote {object, billing_identifier, quantity, usd_micros, credit_millis, qualifier: exact|estimate,
  upper_bound_usd_micros}`); `async` + `webhook_url` + `private` + `target_collection_id`; `images` as files or
  `image_asset_identifiers` (`AssetIdentifier {asset_type: ASSET|CANVAS_ASSET|LAYERED_ASSET|RESPONSE|UPLOAD, asset_id,
  collection_id}`); 200 → `<Op>Response {generation_id, seed, data?: GeneratedImageObject[] (url nullable when unsafe)}`;
  402 and 429 → `GenerationErrorResponse {error, reject_reason: insufficient_funds|subscription_required|daily_limit|
  priority_credit_required|inflight_limit|feature_limit, max_inflight_requests, task_completion_speed}`; async results by
  `GET /v2/generations/{id}` → `GenerationResponse {generation_id, status: pending|completed|failed, created,
  response_type: url, usage_cost_usd_micros, failure_reason, data}`. Video operations are async-only (the 200 is an
  acknowledgement; links expire). Image `quality` is `very_low|low|medium|high` (4.5) — v1's `rendering_speed`
  (`FLASH|TURBO|DEFAULT|QUALITY`) does not exist in v2.
- **Prices are not in the spec or the docs** (the official table loads dynamically); `dry_run` is the price source, per
  request, exact or an estimate with an upper bound. Third-party captures of 2026-08-25: 4.0 Turbo/Default/Quality
  0.03/0.06/0.10 USD per image, remove-background 0.01, upscale 0.06 — labelled as such, never printed as ours.
- `x-tool-description` (44 operations) and `x-fern-examples` (17) are provider-written texts and examples the generated
  tools and the contract tests reuse.

## 2. Data model (types, not prose)

```
OperationClass = "documented" | "spec_only" | "v1_only" | "legacy" | "internal" | "bearer_only"
                 documented: in the v2 docs index (66) — curated tools and the raw call
                 spec_only: a public /v2 path the index does not list (20) — the raw call, flagged `spec_only: true`
                 v1_only:   a v1 capability v2 lacks (training, magic-prompt, snap-mask, provenance, layerize-logos,
                            ideogram-v45, Flux 2 Klein, Ernie, cfg-distilled/fp8/stable, generate-design, graphic, try-on,
                            image-to-image, p-image tiers) — step 5, raw call first, curated later
                 legacy:    unversioned paths whose capability v2 covers (/generate, /edit, /remix, /reframe, /upscale,
                            /describe, /magic-prompt) — never exposed; /datasets and /models are API-key reachable and
                            feed training, so they are v1_only, not legacy: class by capability and effective auth,
                            never by URL age alone (consult F14)
                 internal:  /manage/*, /mini-apps/*, /internal* — never exposed
                 bearer_only: security [BearerAuth] alone — never exposed (not reachable with an API key)
Operation      = { id: OperationId (the spec's operationId), method, path, class: OperationClass, family: Family,
                   model: ModelId | null, body: "multipart" | "json" | "none", request: ZodSchema, response: ZodSchema,
                   errors: {402, 429}, dryRun: boolean, async: "optional" | "only" | "none", docsUrl: URL | null,
                   toolText: string | null (x-tool-description) }  — generated from the snapshot, never written by hand
Family         = "generate" | "precise_edit" | "inpaint" | "remix" | "reframe" | "upscale" | "replace_background" |
                 "remove_background" | "remove_object" | "describe" | "layerize" | "video_text" | "video_image" |
                 "video_reference" | "video_edit" | "tool" | "workflow" | "generation" | "account" | "training"
ModelId        = the last path segment of a v2 operation ("ideogram-4-5", "gpt-image-2-5-flare", "topaz-wonder-3-5", "auto")
Registry       = { [family]: { models: ModelId[] (the spec's order), newest: ModelId (a hand-kept table: Ideogram's newest
                   per family — generate ideogram-4-5, precise_edit ideogram-4-5, remix ideogram-4, describe ideogram-4,
                   inpaint/reframe/replace_background/layerize ideogram-3 — validated in CI: every model id of the
                   spec's /v2 paths is in the registry and every registry id is in the spec, or the build fails with the
                   two lists) } }
Request        = { path: {…}, query: {…}, headers: {…}, body: {media: "multipart" | "json", fields, files} } — the four
                 locations kept apart with the spec's serialization rules (repeated query arrays, JSON-encoded multipart
                 fields, `generation_id` in the path); never one flat object (consult F6)
Lifecycle      = Accepted {generation_id} is what a tool returns by default the moment the API accepts the job; an
                 optional bounded wait (`wait_s`, default 45, max 50: the MCP SDK's client timeout is 60 s — consult F3,
                 Gemini F1) polls GET /v2/generations/{id} (2 s → ×1.5 → 30 s cap, one cap for images and video: within a 50 s wait the gaps never reach it — Gemini F6, step 4 X8) and returns
                 Completed {payload} | Failed {failure_reason} | Pending {generation_id, how to resume}; `ideogram_generation`
                 resumes any id across restarts (operation ids are kept in the result so the client never resubmits paid
                 work). Retries: a POST is retried ONLY when the connection failed before the request was sent or the API
                 rejected it before acceptance (4xx, 429 with Retry-After); never after a possible acceptance (consult F4)
Outcome        = Completed {payload: Payload, usage_cost_usd_micros | null, credits | null} | Pending {generation_id} |
                 Failed {failure_reason} | ContractMismatch {status, generation_id?, issues: ZodIssue[] (bounded, redacted),
                 body_excerpt} — a discriminated union; a paid generation whose body the schema rejects is never passed
                 off as a success (consult F10)
Payload        = Images {items: Saved[] (path | url, resolution, seed?, prompt?, is_image_safe), unsafe: number, safety
                 notes when the response carries them} | Description {description_id, text | json_prompt} |
                 Video {items: Saved[] (mp4)} | Svg {…} | Layered {…} — by the operation's response kind (consult F7)
Quote          = PriceQuote (as the spec) + { usd: Decimal string with 6 places, credits: Decimal, operation, model }
Usage          = GetAccountUsageResponse buckets → { start, end, line_items: {product, endpoint, cost_total, currency,
                   units {unit, quantity, unit_price}, api_key (redacted), source} } — the shape ai-cost will read
Error          = IdeogramApiError {status, code, message, reject_reason?, retry_after_s?, max_inflight?} (402 and 429
                 typed from GenerationErrorResponse; 4xx validation errors never reach the API: zod refuses first)
ToolSpec       = { name: "ideogram_<family>", input: a discriminated union on `model` (JSON Schema `oneOf` per model:
                   exact fields per model, no hallucinated combinations — Gemini F4; the advertised schema's bytes are
                   measured in tests/budget.test.mjs), semantic: Constraint[] (reviewed rules the spec states only in
                   prose: mask ↔ first image, size vs source, file caps per operation — consult F8), handler }
Constraint     = { operation, rule: (req) => Issue | null, text } — reviewed, versioned, tested with negative cases;
                 a 400 the API still returns is formatted as a tool error with the API's message (Gemini F3)
Support        = per release: { operation: OperationId, status: "curated" | "raw" | "planned" } — runtime support is a
                 separate table from OperationClass (consult F9): `ideogram_api` serves only operations whose status is
                 curated or raw in the SHIPPED release; a `spec_only` operation needs `allow_undocumented: true`
FileLimits     = per operation from the spec (describe 10 MB, precise edit 50 MB, generate 25 MB × 5…) — never one cap
                 (consult F12); downloads streamed to disk with a byte counter, never buffered whole (Gemini F7)
RawCall        = ideogram_api { operation: OperationId, params: object (free-form in the ADVERTISED schema — a union of
                   200 request schemas would not fit a client's context, Gemini F2 — validated at call time by the
                   operation's generated schema), files: {field: path}[], dry_run?, allow_undocumented? } + a discovery
                   tool ideogram_operations {family?, operation?} → the operation's fields, kinds, limits and docs URL
QuoteSupport   = the allow-list of operations that declare the `dry_run` parameter (describe and some workflows do not:
                 a dry_run sent to them could run and bill — consult F1); the quote tool refuses the rest locally; the
                 dry_run response is PriceQuote by a reviewed overlay (no operation response references it in the spec)
```

## 3. Module map

```
spec/openapi.json                 the committed snapshot (2.3 MB since 2026-12-24) + spec/SNAPSHOT (each published file's
                                  URL, date and sha256; the unlisted count) — the v1 and v2 files merged with what they
                                  no longer list (ADR-0002: scripts/spec-merge.mjs, scripts/spec-corrections.mjs)
scripts/spec-pull.mjs             fetch both files → correct → merge with the snapshot → diff of the EXPOSED operations
                                  against it (--probe: an unlisted one answering 404 without a key is removed) →
                                  exit 1 with the list (CI weekly job opens an issue; never fails the build on its own)
scripts/spec-import.mjs           the same merge from downloaded copies, no network, every unlisted operation kept
scripts/spec-generate.mjs         @hey-api/openapi-ts (modified 2026-09-30; zod v4 default) with parser.filters.operations
                                  .include = the documented + spec_only + v1_only paths, exclude = legacy|internal|bearer;
                                  plugins: @hey-api/typescript + zod (NO client plugin: the hardened fetch client stays)
src/generated/{types,zod}.ts      output, committed (a reviewer reads the diff; the build does not need the network)
src/spec/operations.ts            Operation[] built from the snapshot at build time (class, family, model, flags, docsUrl)
                                  — typed, frozen; src/spec/classify.ts holds the ONE classification rule;
                                  src/spec/overlay.ts the reviewed overlay (dry_run → PriceQuote, quote allow-list,
                                  per-operation file limits, semantic constraints); src/spec/support.ts the per-release
                                  support table; provider x-tool-description is SOURCE material for our reviewed tool
                                  texts, never shipped verbatim (it carries host-specific instructions — consult F11)
src/registry.ts                   Registry + the newest table + the CI check (tests/registry.test.mjs)
src/client.ts                     as today (retries, Retry-After, allowed download hosts, 50 MB cap) + json bodies,
                                  dry_run query, typed 402/429, `Api-Key` only (never Bearer)
src/budget.ts                     Clock + CallBudget (deadline, cancellation signal) — one per tool call, built in the handler
src/lifecycle.ts                  sync | async | poll | timeout → Result (one function per step, ≤ 40 lines)
src/cost.ts                       quote (dry_run) → Quote; usage → Usage; micros → Decimal strings (never floats)
src/tools/<family>.ts             one curated tool per family: generate, precise_edit, inpaint, remix, reframe,
                                  replace_background, remove_background, remove_object, describe, layerize, upscale
                                  (step 0 migrates the 7 that exist; step 1 adds the rest of the family set)
src/tools/raw.ts                  ideogram_api (step 0) · src/tools/generation.ts (poll a generation_id) · quote.ts
src/tools/curated.ts also holds the three video family tools (step 4) · src/tools/commercial.ts (step 5: the twelve single-operation tools — a FamilyToolSpec with one `operation`, no model input; the file answer of snap mask through client.callToFile) — the order of 2026-10-10 (section 8)
src/tools/reads.ts                one request outside the generation lifecycle: query/path/body by the operation's schemas, the answer
                                  by its response schema, kept raw beside the parsed (steps 2 and 3)
src/tools/account.ts              ideogram_usage · ideogram_invoices · ideogram_api_keys (step 2): decimal sums, the buckets as received
                                  (src/webhooks.ts: the receiver's verifyWebhook, step 2)
src/tools/training.ts             ideogram_datasets · ideogram_dataset_upload · ideogram_train · ideogram_models (step 3, v1)
src/server.ts                     registers the tools of the shipped steps; 16 tools from step 1, 19 from step 2, 23 from step 3
                                  (the eleven families, the alias, quote, generation, the three account tools, the four training
                                  tools, operations, api)
docs/API-REFERENCE.md             generated from Operation[] (family × model × fields) — never hand-edited again
```

Tool naming keeps the 1.x names (`ideogram_generate`, `ideogram_edit` → kept as the alias of `ideogram_inpaint` for one
major version with a deprecation note, `ideogram_remix`, `ideogram_reframe`, `ideogram_replace_background`,
`ideogram_upscale`, `ideogram_describe`), adds `model` to each, and adds `ideogram_precise_edit`, `ideogram_remove_background`,
`ideogram_remove_object`, `ideogram_layerize`, `ideogram_quote`, `ideogram_generation`, `ideogram_api`, then
`ideogram_usage` / `ideogram_invoices` / `ideogram_api_keys` (step 2), the training tools (step 3), `ideogram_video_text` /
`ideogram_video_image` / `ideogram_video_reference` (step 4), later the commercial tools.

## 4. Error policy (what fails loud, what is tolerated and counted)

| case | behaviour |
|---|---|
| a tool input the chosen model does not take | refused before the call: "`<field>` is not a parameter of `<model>`; the models that take it: …" |
| a call without a source image on a family that works on one | refused before the schema and before any request: "`<tool>` needs a source image: …" naming only the source fields the operation takes (image / images, the asset form, the v1 edit's image_urls; the source of pose variants, model swap, precise masked edit, virtual try-on's person and ghost mannequin's photos by their own fields) (step 1, cross-review X4) |
| a body checked against one format, sent in another | the body is checked against the schema of the format it is sent in (JSON without a file, multipart with one) — remove background by JSON needs the asset (step 1, X3) |
| `private` omitted by the caller | sent as `true` on every curated call whose model takes it (the API's default is the plan's setting on some operations, public when the plan has none); `ideogram_api` sends what it is given (step 1, X1) |
| `dry_run` quote `qualifier: estimate` | the quote carries `upper_bound_usd` and says "estimate" — never printed as exact |
| 402 `reject_reason` | the error names the reason and the remedy (add credits / subscription / daily limit / inflight) — never retried |
| 429 | retried with `Retry-After` (today's backoff), `max_inflight_requests` surfaced; after the retries: the error |
| an unsafe image (`url: null`) | counted in `Result.unsafe`, the others saved; the result says how many |
| async timeout | the `generation_id` is returned with `status: pending`; `ideogram_generation` resumes it |
| a download host outside the allow-list | refused and said (today's rule; the list gains the hosts the spec's examples show) |
| a `spec_only` operation through `ideogram_api` | runs, the result carries `spec_only: true` and the docs-index note |
| `legacy` / `internal` / `bearer_only` through `ideogram_api` | refused by class, the message says why |
| a response the generated zod schema rejects | `ContractMismatch` outcome (status, the generation_id when present, bounded redacted issues) — never a success, never silently reshaped; counted |
| a 400 from the API after zod accepted the input | a tool error with the API's message and the field it names (the spec states some rules only in prose) |
| a retry after a possible acceptance | never (one tool call must not create two billed jobs); the Accepted id is returned instead |
| the registry disagrees with the snapshot | the build fails (CI) with both lists |
| the live spec differs from the snapshot | the weekly job opens/updates ONE issue with the diff of exposed operations; the build is untouched |
| a call with a side effect fails (create a dataset, upload its assets, start a training — step 3) | one typed outcome, `sendOperation` in `src/tools/reads.ts`, never a throw: `refused` (a 4xx: nothing happened), `not-sent` (the client's typed `details.sent: false` — the budget ended or the connection was refused before anything left — or a refusal raised here before any request), `unknown` (it may have reached Ideogram) or the answer checked against its schema. Each tool says what the kind means for it: a refused or never-sent upload "Nothing was uploaded"; an unknown one "the assets MAY be in the dataset: show it before uploading again"; an unknown train "a training MAY have started and will be billed"; a create answered off its schema or unknown "a dataset MAY have been created: list before creating again". A dataset this call created is the first line of every answer that follows (step 3, r1 M1/M2, r2 M11/M12, the step-back's counterpart read) |
| the raw answer cannot be written to the output directory | best-effort (`rawLines`): the answer has already happened on the server, so the directory that cannot be written never turns a success into an error — the answer is shown inline (≤ 64 KB) and counted in `rawWriteFailures` (the step-back read of 2026-10-11: a started, billed training was lost when `mkdir` failed) |
| an operation whose 200 is a file (snap mask: image/png) | `client.callToFile`: the one send loop of `call()` (the body's cap, the 429 and never-sent retries, the typed errors), then the body streamed into the output directory under the image cap and types, as a download is; `inline_images` returns it as image content too; no `wait_s` (it answers within the call). A 200 whose file cannot be written is ANSWER_NOT_SAVED: "the operation ran and answered; the file is lost here" — never "may have run"; a 5xx says the request MAY have run (never resent) (step 5, cross-review X5/X9/X10) |
| an operation served raw whose prose states a rule its schema does not (exactly one of two forms, a request-wide count, a prompt choice) | the rule is a constraint anchored to that prose (both ways, the anchor test reads the field's and the body's description in every body the operation takes) or an entry of the one source rule — never left to the API's 400 after a billed request (step 5 r1, Codex/Copilot: colorways, material swap, virtual try-on, text layerizer, ghost mannequin, the v1 Ideogram 4 generations, the v1 edit's image_urls) |
| a v1 synchronous generation through `ideogram_api` (v45, ernie, flux, the P-Image tiers: no `async` field, no job) | runs inside the call's 55 s budget or ends with the budget's typed error; the `_async` twin is the operation to prefer — a named limit, as `ideogram_api`'s refusal of `async: false` on the operations that take it (step 5, cross-review X16) |
| an operation that is no job answers with a `generation_id` (provenance verify names the generation that made the image) | the answer is a record, never polled: `async` is `only` for an acknowledgement (a generation id with at most its time, status and seed), `none` for an answer with facts of its own (step 5, `asyncKindOf`) |

## 5. Costs and bounds

| bound | value | why |
|---|---|---|
| tools/list from step 1 | 16 tools (19 from step 2: 79 115 bytes over a real session on 2026-10-10, after step 1b's inline_images text; 23 from step 3: 83 184 bytes; 26 from step 4: 98 341 bytes, the three video families 15 KB on the wire — the budget is 104 KB from step 4, 88 KB through step 3, 80 KB through step 2), advertised schema ≤ 144 KB serialized (136 KB through the snapshot of 2026-10-07: the 21 model variants the snapshot of 2026-12-24 added cost 11.1 KB; 104 KB through step 4; the twelve single-operation tools of step 5 cost 32.8 KB with their field sentences: 132 254 bytes measured 2026-10-11), measured in `tests/budget.test.mjs` (73 582 bytes over a real session on 2026-10-10: step 1's four families cost 7.3 KB of schema and `private` on every variant 2.8 KB; 64 KB was the estimate before step 1; a definition shorter than its `$ref` is inlined) | the count alone says nothing (consult F15): the bytes and the routing accuracy are what a client pays |
| generated code | ≤ 800 KiB committed (`src/generated/`; ≤ 600 KiB through the snapshot of 2026-10-07) | the exposed operations' schemas × zod; filtered to the exposed operations; the snapshot of 2026-12-24 added 48 operations and the kept surface (ADR-0002) |
| download cap | 50 MiB for an image (`MAX_DOWNLOAD_BYTES`); 512 MiB for a video (`MAX_VIDEO_DOWNLOAD_BYTES`, passed by the video result) — an estimate from bit rates (a 4K × 15 s MiniMax or a 1080p × 30 s Seedance mp4 is far above 50 MiB; no real video was measured). Named limit: every download runs inside the call's 55 s budget and a re-collect starts the transfer over — a video that cannot arrive in time is "Not saved" with its link for the client to fetch (step 4 r1, Codex) | a billed video must not end "Not saved" on a cap sized for images (step 4, cross-review X6) |
| one budget per tool call | `CallBudget` (src/budget.ts): deadline = start + 55 s (the caller's 60 s minus a margin) and the caller's cancellation signal (the SDK's `extra.signal`); every HTTP attempt, retry sleep (Retry-After included), poll and download of the call is judged against what remains; a POST is resent only when the time left covers an attempt as long as the one just rejected; a download the budget cuts is "Not saved" beside the id; one attempt is bounded by the budget's remainder — the 120 s attempt cap only where a longer budget leaves more, never inside a tool call | pieces of a call bounded apart (a sleep budget, a per-request timeout) added up past the caller — step back after #36 r2 (Codex: a 429 answered at 40 s was resent at 70 s) |
| wait inside a tool call | default 45 s, max 50 s, then Pending {generation_id} | the MCP SDK's client timeout is 60 s (consult F3) |
| poll | 2 s → ×1.5 → 30 s cap, the same for video (the gaps 2, 3, 4.5, 6.75, 10.1, 15.2 s never reach it within a call); `ideogram_generation` resumes without limit | 180 polls per video would court 429s (Gemini F6); a video cap was a knob with no effect (step 4 X8) |
| upload | per operation from the spec (describe 10 MB, precise edit 50 MB, generate 25 MB × 5…), enforced before the call | one cap was wrong for both ends (consult F12) |
| download | streamed to disk with a byte counter, 50 MB cap, allow-listed hosts | today's downloader buffers the whole body before the cap (consult F12) |
| live tests | `dry_run` only in CI: 0 USD; real generations by hand, each named with its quote | cost is counted (§0 of the operator's rules) |

## 6. Test plan

The plan of 2026-10-07; the suite today is one golden scenario and the verdict tests (`docs/SYSTEMIC.md` §2).

- `tests/registry.test.mjs` — every /v2 model id in the spec is in the registry and the reverse; `newest` ids exist.
- `tests/classify.test.mjs` — the 200 operations fall into the six classes with the counts above (66/20/58/15/9/32);
  a documented path is never `spec_only`; a Bearer-only path is never exposed.
- `tests/contract.test.mjs` — for every exposed operation: the generated zod schema parses the spec's `x-fern-examples`
  request/response (17 operations) and a synthetic minimal request; `ideogram_api` refuses `legacy`/`internal`.
- `tests/tools.test.mjs` — each curated tool: input → form/json body (field placement, file fields, the model-field
  refusal), result shaping (unsafe count, cost unknown vs known), the lifecycle against a fake server (sync, async →
  completed, async → failed, async → timeout → pending id), 402/429 typing.
- `tests/live-dry-run.test.mjs` — behind `IDEOGRAM_API_KEY`: every curated operation with `dry_run=true` (0 USD) must
  return a `PriceQuote`; the quotes are written to `docs/PRICES-<date>.md` as the price evidence (labelled "quotes of
  <date>, your account's prices may differ").
- `tests/wire.test.mjs` — independently authored wire fixtures (the exact bytes a known-good request produces:
  multipart boundaries, JSON-encoded multipart fields, repeated query arrays, the path id) and negative semantic cases
  (a mask without an image, a size with a source, a 60 MB describe upload); mutation-checked (consult F13).
- `tests/budget.test.mjs` — the serialized tools/list of the shipped release ≤ the budget of section 5.
- The dry_run suite needs an account with a non-zero balance (Gemini F10: a quote may check the balance) — said in the
  test's skip message.
- Each new check must fail on the previous version (Step 1b's rule), by behaviour, not by absence: the lifecycle tests
  fail on the v1 client because it waits instead of returning an id; the wire tests fail because v1 sends
  `rendering_speed` where v2 takes `quality`.

## 7. Versioning and migration (2.0.0)

Compatibility is defined per operation and model, not globally (consult F2): in v2 `ideogram-3` and `ideogram-4`
still take `rendering_speed` (lowercase `turbo|default|quality`), only `ideogram-4-5` takes `quality`
(`very_low|low|medium|high`); `FLASH` exists nowhere in v2. A 1.x call maps through a compatibility adapter: the
uppercase value is lowercased for the 3.x/4.0 models, mapped to `quality` for 4.5, refused with the table otherwise; the
result says what was mapped. `model` values are the spec's ids (`"3.0"` / `"4.0"` accepted as aliases for one major);
`ideogram_edit` is an alias of `ideogram_inpaint`; the 1.x names and aliases stay through 2.x and leave in 3.x (consult
Q5). **The default `generate` model stays `ideogram-3`** (cost-neutral for a 1.x call that omits `model` — Gemini F5,
consult Q5); the README leads with `ideogram-4-5` and `ideogram_quote` tells the price before a call. Switching the
default is the operator's call, recorded in the CHANGELOG when taken.

## 8. Steps (one release per finished family — Invariant #15)

| step | release | content |
|---|---|---|
| 0 | 2.0.0 | this note + ADR-0001 (OpenAPI as the source of truth); spec snapshot + generator + registry + classes; client on v2 (json, dry_run, typed 402/429); lifecycle; cost (quote); the 7 existing tools on v2 with `model`; `ideogram_quote`, `ideogram_generation`, `ideogram_api`; API-REFERENCE generated; README truth |
| 1 | 2.1.0 | `ideogram_precise_edit` (4.5), `ideogram_remove_background`, `ideogram_remove_object`, `ideogram_layerize` (the transparent, custom-model and character variants shipped in step 0 as models of the family tools) — every image family of the index; then, opt-in for a client without file access: inline image content in a tool's result (base64, under a byte cap) and an HTTPS URL as an image input (public hosts only, no redirects, the field's own size limit; the threat model in section 9b) |
| 2 | 2.2.0 | `ideogram_usage` (the shape ai-cost reads: the buckets unchanged after the sums), `ideogram_invoices`, `ideogram_api_keys` (`src/tools/account.ts`); the webhook signature helper `verifyWebhook` (`src/webhooks.ts`: Ed25519 against the JWKS, documented in the README); a spec-only operation of a curated family is raw |
| 3 | 2.3.0 | v1-only custom-model training (`src/tools/training.ts`): `ideogram_datasets` (list / search / one), `ideogram_dataset_upload` (create from a name + upload images, captions, archives through the one upload loader), `ideogram_train` (4.0 / 3.0, plain or advanced by the hyperparameters given, each schema its own), `ideogram_models` (list / one) — the official MCP's third headline workflow; `train_dataset_model` raw |
| 4 | 2.4.0 | `ideogram_video_text`, `ideogram_video_image`, `ideogram_video_reference` on the family mechanism (one tool per video family, a model enum each; async only; the `videos` payload saved as mp4, never inline; audio references MP3/WAV); the spec-only video edit raw |
| 5 | 2.5.0 | the commercial tools and workflows (each its own inputs; the customer-specific ones — skechers, swan, sole-swap — through `ideogram_api` only), the rest of v1 (magic-prompt-v4, snap-mask, layerize-logos, provenance/verify) and the v1 model variants through `ideogram_api`. Delivered 2026-10-11: the eight documented commercial tools and the four v1 utilities as single-operation tools on the family mechanism (`FamilyToolSpec.operation`); every spec-only / customer-specific tool and workflow and every v1-only operation of a curated family raw; planned 0 |

The order after step 2 was changed on 2026-10-10 (operator GO on the RAR: training before video because the official
MCP ships it as a headline workflow and video is eleven operations of another medium without a demand signal; the
commercial tools last because part of them are one customer's endpoints). The families of the steps are unchanged.

A client that never generates video still receives the video tools' 15 KB in tools/list: a way to hide families
(an environment variable naming the families a server advertises) is a follow-up for a later step, not a reason to
drop the per-model exactness.

## 9. Out of scope

Bearer-only and internal operations (the web app's); remote HTTP transport and OAuth (Ideogram's own MCP owns that
niche); a local price table (the quote is the price); exposing `legacy` paths.

## 9b. Remote inputs and inline results — threat model (step 1, 2026-10-10)

A client without access to this machine's files (ChatGPT's connectors, Claude Desktop) holds its images as URLs and
reads a result only from the tool's answer. Two opt-in surfaces serve it; both are bounded as what they are.

**An image given as an https URL** (`image`, `images`, `mask`, every image file field; `src/remote-input.ts`,
`src/uploads.ts`). The URL comes from the model, so the server makes a request on the model's say-so.

| asset | threat | control |
|---|---|---|
| this machine's network | the model is talked into fetching an internal address (a metadata service, a database admin page, a printer) — SSRF | https only; no credentials in the URL; no IP literal; no local or single-label host name (`localhost`, `*.local`, `*.internal`, `*.home.arpa`, …, a trailing dot stripped first); every address the host resolves to must be public (loopback, RFC 1918, link-local, carrier-grade NAT, reserved, multicast, and in IPv6 unique-local, link-local, site-local, multicast and the embedded IPv4 forms — mapped `::ffff:`, NAT64 `64:ff9b::`, 6to4 `2002:`, compatible `::a.b.c.d` — refused); a lookup that fails is named with its cause; the lookup is a separate step before the fetch |
| the same, through a hop | a public host answers with a redirect to a private one | a 3xx is refused, never followed (as the download client does) |
| this process's memory and the call's time | a huge or slow body, or many of them | the inputs are fetched one after another; each body is read with a byte counter under the FIELD's own limit and the room the REQUEST cap still leaves (a body over it is cut as it arrives, never held whole), the declared length checked first, an empty body refused; the fetch runs under the call's budget and its cancellation signal, and its end is said as the budget's |
| the request to Ideogram | a non-image body sent as an image | the Content-Type must be one the field takes (the three image types, or the font types for a font field); the part is named `<field>.<ext>` from that type, never from the URL |
| the local files | a URL input weakening the local checks | local files are checked first and a failing one stops the call before any fetch; the request cap is checked on the parts as sent |

| the lookup's answer | a host that answers the lookup with a public address and the connection with a private one (DNS rebinding, TTL 0) | the connection is made to the very address the lookup answered and was judged (`node:https` with that address as the socket's lookup, the host name as SNI and `Host`); the name is never resolved a second time — a test pins a name that resolves nowhere to the loopback and reads the Host header |
| a local file beside a URL | a local file replaced while a remote input downloads | every local file is checked and READ before any fetch; the bytes read are held to the field's limit (a file that grew is refused) |

No residual on the fetch itself remains named; the lookup cannot be cancelled (it ends the call, its answer is
dropped) and a public host is reachable by anyone on the internet anyway. A test server on the loopback is reachable only with the client built for it
(`loopbackRemoteInputs`, a client option of its own, off by default: it relaxes the scheme, the IP-literal and the
address checks and nothing else — a URL with credentials stays refused); the server never sets it, and a test proves
the default context refuses an http loopback URL, an IP literal and a local name. Every judged address is handed to
the socket (Node's happy eyeballs picks a reachable one among them), never one that was not judged.

**Images returned inline** (`inline_images: true` on every tool that saves images: the family tools,
`ideogram_generation`, `ideogram_api`). Each saved image under 3.75 MB (`INLINE_MAX_BYTES`: the model APIs behind the
clients take 5 MiB of base64 per image, 3 932 160 raw bytes — Anthropic's "image exceeds 5 MB maximum" is measured on
the base64), up to 10 MB of images per result (`INLINE_MAX_TOTAL_BYTES`), is also returned as MCP image content
(base64, its media type without parameters, `image/jpg` as `image/jpeg`); the others are named with their size and
stay by path. Opt-in because base64 bytes land in the client's context on every call, and
default off so a file-reading client pays nothing. The file is read back from the output directory, never held in
memory twice.

## 10. Open questions — answered by the consult (section 12)

1. One tool per family with a `model` enum and a union of fields, or one tool per (family, model)? The first keeps ~15
   tools; the second gives exact schemas per model but 60+ tools.
2. Commit the generated code (`src/generated/`) or generate at build time? (Reviewers read diffs; the build must not need
   the network — the note says commit.)
3. `ideogram_api` from day one: does a raw validated call undermine the curated tools' UX for LLM clients, or is it the
   honest "everything the platform offers" answer until a family is curated?
4. The snapshot drift job: weekly issue vs failing CI on provider changes.
5. Keeping the 1.x tool names with aliases for one major, or a clean break at 2.0.0?

## 11. Validation before the PR

Measured on the PR's head (branch `qmt/v2-foundation`, 2026-10-07):

| what | measured | budget / rule |
|---|---|---|
| operations in the snapshot | 200; 239 on 2026-12-24 (136 published, 103 unlisted — ADR-0002) | — |
| classes (the one rule, `src/spec/classify.ts`) | documented 66 · spec_only 20 · v1_only 41 · legacy 32 · internal 9 · bearer_only 32; on 2026-12-24 documented 115 · spec_only 17 · v1_only 39 · legacy 32 · internal 4 · bearer_only 32 | `test/classify.test.mjs` pins the counts |
| generated code (`src/generated/`) | 438 932 bytes; 724 585 bytes with the snapshot of 2026-12-24 | 614 400; 819 200 since 2026-12-24 (`scripts/spec-generate.mjs`) |
| tools/list over a real MCP session | 12 tools, 62 871 bytes (2.0.0); 16 tools, 73 582 bytes (step 1, 2026-10-10); 19 tools, 79 115 bytes (step 2, after step 1b); 23 tools, 83 184 bytes (step 3); 26 tools, 98 341 bytes (step 4, measured at d0222c5); 38 tools, 132 254 bytes (step 5); 38 tools, 143 318 bytes (the snapshot of 2026-12-24: 21 more model variants) | 147 456 since 2026-12-24, 139 264 since step 5 (106 496 through step 4), 90 112 through step 3, 81 920 through step 2 (`test/budget.test.mjs`) |
| support | curated 40 · raw 7 · planned 80 · unsupported 73 (2.0.0); curated 44 · raw 4 · planned 79 · unsupported 73 (step 1); curated 47 · raw 5 · planned 75 · unsupported 73 (step 2); curated 57 · raw 6 · planned 64 · unsupported 73 (step 3); curated 68 · raw 7 · planned 52 · unsupported 73 (step 4); curated 80 · raw 47 · planned 0 · unsupported 73 (step 5) | `src/spec/support.ts` |
| tests | 178, all passing after step 5 (`npm test`; the live dry-run suite included when a key is set) — 83 at 2.0.0 | — |
| live dry-run suite (`test/live-dry-run.test.mjs`, funded key) | 33 quotes in `docs/PRICES-2026-10-07.md`, 4 custom-model skips, 0 failures, 0 USD; 2026-10-11 after step 5: 51 quotes, 2 operations not available to the test key (ad localizer, ghost mannequin), 4 custom-model skips, 0 failures, 0 USD (`docs/PRICES-2026-10-11.md`) | every curated quotable model |

Commands green at the head: `npm run typecheck`, `npm test` (83), `npm run spec:check` (regeneration byte-identical),
`node scripts/api-reference.mjs --check`, `actionlint` on both workflows, `npm audit --omit=dev --audit-level=high`
(0). The generator toolchain (`scripts/spec-gen/`, dev-only, never installed by users) pins js-yaml 4.3.2 through an
exact `overrides` entry (the nested copy openapi-ts' ref-parser pins carried GHSA-52cp-r559-cp3m / GHSA-5p4m-2wfm-xmqj /
GHSA-2883-xcg3-v3hh — #38); CI audits that lockfile too (`npm audit --prefix scripts/spec-gen --audit-level=high`), so a
regeneration cannot reinstall the advisory tree unseen; it runs only on a maintainer's machine against the committed snapshot.

What the live suite found: the test's own PNG fixture wrote its size as one byte, so a 1024-pixel image had a zero
IHDR and the API answered "Could not read a source image." (fixed: the size as 32-bit big-endian); and the API refuses
a character model without a character reference with a 400 the schema does not state → the overlay constraint
`character-needs-reference`.

Commits: `02f27bf` spec: the OpenAPI snapshot, the classification rule and the generated code · `d3fea91` spec:
Operation[], the reviewed overlay, the support table and the model registry · `6919a0e` client, lifecycle and cost on
the v2 API · `11cca3e` tools: the curated families on v2 with a model per call, quote, generation, discovery and the
raw call · `df245cc` drift check, generated API reference, README/CHANGELOG/ADR/SECURITY · `67696ee` this section ·
`d49e03b` version 2.0.0, the live suite, the character rule · the self-review fixes (below).

Self-review of the head (Step 1 of the review pipeline, before the external round): the download client had dropped
1.x's `redirect: "manual"` — fetch followed redirects, so the host allow-list could be skipped by a hop and the
`REDIRECT_BLOCKED` branch never ran (P1, a regression against 1.2.1; fixed, with a test that fails on the previous
head); a `Retry-After` of 300 s or more was dropped from the error and the 429 retried after 1 s (P2: reported
whatever its size, not retried beyond 300 s); a 2xx whose body the connection cut off surfaced as a bare TypeError
(P2: typed `RESPONSE_READ_FAILED`, saying the job may be running); `ideogram_api` passed header parameters unchecked
(P3: refused unless the operation declares them — none does in this snapshot). Each fix has a test that is red on the
code before it.

Deviations from the note, confirmed in review: the generator runs from its own toolchain `scripts/spec-gen/`
(openapi-ts needs the TypeScript 6 compiler API, TS 7 has none) and `classify.ts` landed in the first commit (the
generator config imports it); `docsUrl` is null everywhere (the snapshot has no per-operation URL — `DOCS_INDEX_URL`
instead); `/v1/edit`, `/v1/edit-lite`, `/v1/.well-known/jwks.json` added to v1_only and
`/integration-assets/{external_ref}` classed legacy; spec_only `/v2/image/*` operations are `raw` behind
`allow_undocumented` (else the flag could never apply in 2.0.0); curated tools leave `webhook_url` /
`target_collection_id` to `ideogram_api` (schema budget; `private` joined every curated variant in step 1 — cross-review X1); `ideogram_edit` advertises a pointer, not a schema copy;
FLASH → `quality: very_low` on the models that take `quality`, refused on those that take `rendering_speed`; extra
modules `src/wire.ts`, `src/uploads.ts`, `src/counters.ts`, `src/spec/facts.ts`, `src/spec/fields.ts`,
`src/tools/{family,compat,fields,results,context,curated,discovery}.ts`; a body schema is chosen per media type
(remove-background's multipart and JSON schemas differ; the generator emits one).

Review scope: `spec/openapi.json` (the provider's 1.1 MB document) and `src/generated/*.ts` (generator output, byte-identical
to what the snapshot generates — CI proves it) are marked `linguist-generated` and `-diff` in `.gitattributes`: GitHub
collapses them and the review packets list them as not reviewed; what is reviewed instead is `openapi-ts.config.ts`,
`scripts/spec-generate.mjs` and the classification lists.

## 12. Consult (2026-10-07, before the first line of code)

Codex gpt-6-astra xhigh (read-only, `docs/consults/2026-10-07-design-v2.codex.json`) and Gemini 3.1 Pro
(`docs/consults/2026-10-07-design-v2.gemini.json`). Answers: Q1 one tool per family with a `model` enum, exact schemas
per model (discriminated union, not a flat union) — both; Q2 commit the generated code, the snapshot, the overlay and the
generator config, deterministic regeneration checked in CI — both; Q3 keep `ideogram_api` from day one as an advanced
fallback restricted to the shipped support table, with a discovery tool and undocumented operations opt-in — both (Gemini:
never one giant schema); Q4 a weekly issue with semantic drift, CI tied to the snapshot — both; Q5 keep the 1.x names
through 2.x with real compatibility adapters (Codex) vs a clean break (Gemini) — Codex's, because aliases without
behaviour would break callers that omit `model`. Findings taken into the note: F1 quote allow-list (describe and some
workflows have no `dry_run`), F2 compatibility per model (3.x/4.0 keep `rendering_speed`), F3 return the id at
acceptance, bounded wait ≤ 50 s, F4 no retry after a possible acceptance, F5 the PriceQuote overlay, F6 the four request
locations, F7 payload kinds (description, video, svg, layered), F8 semantic constraints apart from structural schemas,
F9 runtime support apart from class, F10 ContractMismatch, F11 provider texts as source only, F12 per-operation file
limits and streamed downloads, F13 independent wire fixtures, F14 `/datasets` and `/models` are v1_only (capability and
auth, not URL age), F15 a measured schema budget; Gemini F5 the default model stays `ideogram-3`, F6 the poll cap, F8
safety notes, F9 credits beside USD, F10 the balance note. Not taken: Gemini F2's "remove `ideogram_api`" — the raw tool
advertises a small schema (`operation` + free-form `params`) and validates at call time, which answers the size concern.

# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.6.0] - 2026-12-24

### Added

- The models Ideogram published by 2026-12-24, in the curated tools: Ideogram 4.6 in `ideogram_generate`,
  `ideogram_remix` and `ideogram_precise_edit` (with `auto`); GPT Image 2.6 Flare and Sunburst, Nano Banana 2.1 and 3,
  Seedream 5.5 in `ideogram_generate`; Ideogram 4.5, 2a and 2.0 in `ideogram_remix`; `auto` in `ideogram_reframe`;
  Ideogram 4.5 in `ideogram_replace_background`; Topaz Wonder 4 in `ideogram_upscale`; Ideogram 4.6 Layerize,
  Seedream 5.5, 5.0 Pro and 5.0 Flash, Nano Banana 3 and `auto` in `ideogram_layerize` (with the design's editable
  page). Each model takes the fields its specification lists; the defaults are unchanged.
- New families through `ideogram_api` (listed by `ideogram_operations`): SVG (`svg`: Ideogram Vector 1, GPT Image 2.6,
  the vectorizer), 3D (`three_d`: Tripo, Hunyuan 3D, Meshy, Seed3D, auto), segment (SAM 3), text layerize and the
  layerized design's HTML, video upscale (Topaz Starlight 2.7, auto) and the one-operation video models
  (`video_generate`: Kling 3 Standard, 4 and 4.5 Preview, Seedance 2, 2.5, 2.5 Flash and 2.6, MiniMax H3, Muse Video
  2, Happy Wan, Gemini Omni Flash 1.2, P-Video 2 Pro, auto — one operation takes the prompt, the frames and the
  references together, so it is not a model of the three video tools). A prompt alone is enough where the
  specification allows it (the one-operation video models, Seedance from references only, SVG generation, 3D from a
  prompt or a front view — not both); an SVG generation is polled and the SVG saved; the layerized design's HTML is
  saved as a file, never opened; a design layerizer's result keeps its editable document, its layerize id and its
  layered SVG beside the base image.
- Four more reasons a 402 or 429 can name (`app_user_limit`, `guest_limit`, `ip_limit`, `guest_capacity`), each said
  with what to do.

### Changed

- Ideogram now publishes its API as two files (v1 and v2) that no longer list 112 operations of the earlier
  snapshot. 103 of them still have their route (asked without a key, they do not answer 404) and are kept, marked
  unlisted; every tool stays. Nine routes are gone (they answer 404 as a made-up path does) and are removed: through
  `ideogram_api`, `post_generate_design_v4`, `post_generate_design_v4_async`, `post_text_layerizer` and
  `post_vectorizer` (the vectorizer is now `svgGenerate_post_vectorizer`), and five mini-app routes no API key
  reached. The operations kept say so (`ideogram_operations` shows `unlisted since 2026-12-24`, an `ideogram_api`
  answer says it may be withdrawn), and every curated call sends what it sent before — JSON where it sent JSON, `private:
  true` where the model took it, the asset identifiers and collections the published files no longer describe
  ([ADR-0002](https://github.com/qmediat/ideogram-mcp/blob/main/docs/adr/0002-two-published-files-and-the-unlisted-operations.md)).
  The models first published on 2026-12-24 list no `private` field, so none is sent to them.
- `server.json`'s description is 95 characters: the MCP Registry refuses one over 100 — it refused the 140 characters
  of every release published since 2026-10-27, so it still lists 2.0.0. `npm run check:supports` (run by CI on every
  pull request) fails on a description outside 1–100 characters.
- Development only: the specification snapshot is both published files merged with what they no longer list
  (`scripts/spec-merge.mjs`; `node scripts/spec-import.mjs <date> v1=<file> v2=<file>` from downloaded copies), the
  published defects corrected by named rules (`scripts/spec-corrections.mjs`); `spec/SNAPSHOT` records each file with
  its URL, date and hashes. The weekly drift job reads both files and asks each unlisted operation without a key
  (`--probe`): one that answers 404 is reported removed. The generated-code budget is 800 KiB and the tools/list budget
  144 KiB (the golden's recorded answers hold the provider examples the published files no longer carry).

- Development only: `npm run check:supports` compares `server.json` (`version` and every `packages[].version`) and the
  root of `package-lock.json` (`version`, and `packages[""].version` where the lockfile has that map) with
  `package.json` too, beside the README heading, and prints every mismatch; both files are required. The publish
  workflow runs it instead of its own `server.json` step, which stays only for a tag older than the script.
  `npm run check:addresses` (`scripts/check-addresses.mjs`, run by CI and by the publish workflow) fails on an email
  address outside `qmediat.io` in a tracked text file — a repository's fixture addresses are allowed only in their own
  file — and exits 2 when a tracked file cannot be read. Every address-shaped text — a last label of two or more
  letters — outside the allowed domains and their subdomains is reported, nothing is exempt by its shape, and an exact
  per-file allowlist in the script holds what a file must show. Nothing in the published package changes.
- Development only: both lockfiles take cross-spawn 7.1.2 (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh and
  GHSA-w3gc-668g-rf8f, critical, Windows command and argument injection in 7.0.0–7.1.0): the root lockfile through
  `npm audit fix` (the SDK's range takes it, so a fresh install of the package already resolves a fixed version), the
  generator's (`scripts/spec-gen/`) through an exact `overrides` entry beside js-yaml's, because `@hey-api/shared` pins
  7.0.6. CI's two audit steps pass again.
- Development only: CI runs a pull request (and a push to main) on Node 22 — the lowest version `engines` allows —
  and only what the change reaches: `scripts/ci-scope.mjs` maps the changed files to the test files, the
  generated-code check and the two audits they ask for; lint, typecheck, `check:supports` and `check:addresses` run on
  every event, and the scope step fails when the script prints no scope. A weekly run and a manual one
  (`workflow_dispatch`) run everything on Node 22 and 24. The required status check is "Node 22".

### Dependencies

- Runtime: `@modelcontextprotocol/sdk` 1.32.3 (was 1.32.1). The repository's lockfile takes `hono` 4.13.28
  ([GHSA-fchq-xxfc-3c5m](https://github.com/advisories/GHSA-fchq-xxfc-3c5m), low: the AWS Lambda adapters, which this
  server does not use).
- Development: `@babel/core` and `@babel/eslint-parser` 8.1.8, `eslint` 10.17.0 (with `minimatch` 11.0.18), `jscpd`
  5.4.4 (the duplication baseline lowered to what it measures), `prettier` 3.10.3, `typescript` 7.1.2, `@types/node`
  22.20.8; the specification generator's `semver` 7.8.6 through an exact override
  ([GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6), moderate); CI's GitHub Actions pins.
  `npm audit` on both lockfiles reports none.

## [2.5.2] - 2026-11-15

### Changed

- Documentation: the README is one screen (install, try it, the tools by group, what it supports, the docs); the
  reference moved to `docs/` — `docs/CONFIGURATION.md`, `docs/TOOLS.md`, `docs/PRICES.md` (an index of the measured
  quotes), `docs/TRADEMARKS.md`, the development commands to `CONTRIBUTING.md`; `AGENTS.md` holds the commands, the
  places and the rules for coding agents (`CLAUDE.md` points at it). The README's "Supports" list names the version it
  was checked for, and `npm run check:supports` — run by CI and by the release workflow before staging — fails while
  that version differs from `package.json`'s. Nothing in the published server changes.

### Development

- The repository's lockfile: `npm audit fix` — `qs` 6.17.1 (was 6.16.0,
  [GHSA-6pq8-jhm2-2vcw](https://github.com/advisories/GHSA-6pq8-jhm2-2vcw)) and five moderate advisories; `npm audit`
  on the repository reports none. `package-lock.json` is not part of the published package and the dependency ranges
  in `package.json` are unchanged, so an install resolves its own tree as before.

## [2.5.1] - 2026-10-20

### Changed

- Development only: `npm run lint` checks the structure of the code with a shared preset (ESLint with Babel's
  TypeScript parser — TypeScript 7 has no JavaScript API for typescript-eslint —, jscpd for repeated blocks, a ratchet
  that keeps the recorded baselines from growing); CI runs it. Nothing in the published package changes.
- Internal: the usage, raw-call, file-answer and training tools each hand one step to a function of its own (the usage
  query, the upload fields, the failed file answer, the training request), so the formatter adopted next keeps every
  function within 40 lines; three complexity baseline entries are gone. Behaviour unchanged.
- Internal: every refusal that quotes a Zod error's issues (`path: message`) is built by one helper, `src/issues.ts`
  (seven inline copies in six files before). Messages unchanged.
- Development only: Prettier formats the code (`npm run format`; `npm run lint` checks it, in CI too), printWidth 120 —
  the style the code already had; the code reformatted once, in three pull requests that each fit one review
  (`scripts/`, `src/`, `test/`); `.git-blame-ignore-revs` names all three.
- Runtime dependencies: `@modelcontextprotocol/sdk` 1.32.1 (was 1.32.0) and `zod` 4.6.7 (was 4.6.5).
- Development only: `@babel/core` and `@babel/eslint-parser` 8.0.7, `jscpd` 5.4.1, `prettier` 3.9.10 (the code's
  formatting is unchanged), and `actions/setup-node` 7.1.0 in the workflows.

## [2.5.0] - 2026-10-11

One release for steps 1–5 of `docs/DESIGN-ideogram-v2.md`: the paragraphs below state each step's counts as they stood after that step; the release ends at 38 tools (tools/list 131 396 bytes, budget 136 KB), support curated 80 · raw 47 · planned 0 · unsupported 73, 178 tests. Nothing a 2.0.0 client used is removed (the `video` input of `ideogram_generation` existed only inside this series).

Step 1 of `docs/DESIGN-ideogram-v2.md`: every image family of Ideogram's documentation index has its own tool.
Step 2: the account — usage and spend, invoices, API keys — and the webhook signature helper.
Step 3: custom-model training — datasets, their assets, the training of an Ideogram 4.0 or 3.0 model, the models.
Step 4: video — from a prompt, from an image, from references.
Step 5: the commercial tools and the v1 utilities, each one operation; nothing of the specification is planned any more.

### Added

- A file field (image, mask, reference and style images, fonts) takes a public `https://` URL beside a local path, on
  every tool (the family tools, `ideogram_quote`, `ideogram_api`): fetched one after another under the field's own
  limit and the room the request cap leaves, as a type the field takes, from a public host only — no IP literal, no
  local name, no private / loopback / link-local / carrier / site-local / mapped / translated address after
  resolution, no redirect followed, never an empty body — inside the call's budget, over a connection pinned to the
  very address the lookup answered (a DNS rebinding reaches nothing), local files read before any fetch, every
  failure named with the URL and its cause; the threat model is section 9b of the design note.
- `inline_images: true` on every tool that saves images (the family tools, `ideogram_generation`, `ideogram_api`):
  each saved image under 3.75 MB (the model APIs behind the clients take 5 MiB of base64 per image), up to 10 MB per
  result, is also returned as MCP image content with its media type normalized, for a client without access to this
  machine's files; the others are named with their size and stay by path. Off by default.
- `ideogram_usage`: the organization's billed API usage as Ideogram reports it (`GET /v2/account/usage`: dense time
  buckets of line items — product, endpoint, cost, billed units, the redacted API key, the source), the last 7 days
  by day (24 hours by hour) unless told otherwise, a range over the API's span (92 days at `1d`, 168 hours at `1h`)
  refused before asking, summed per product, unit and currency as decimal strings (never floats; an amount the sums
  cannot read is counted and listed, not summed — an unreadable quantity leaves the cost in), the buckets written
  exactly as received to a JSON file in the output directory (named by the whole query, owner-readable: the line items
  carry emails and key prefixes) and printed too when under 64 KB: the shape ai-cost reads; the end of the range is
  always sent, so the span the tool checked is the span the API sees; every account answer — the invoices, the API
  keys, one off its specification (reported as such, never as a success) — is written to an owner-readable file the
  same way and shown inline under 64 KB. `ideogram_invoices` and
  `ideogram_api_keys` list what their endpoints return as received. All three need an organization-admin key: a 404
  is said as that, with Ideogram's words. Reads only, never billed.
- `verifyWebhook` (`dist/webhooks.js`): the canonical message Ideogram signs
  (`request_id\nuser_id\ntimestamp\nsha256_hex(body)`) checked against the JWKS of `GET /v1/.well-known/jwks.json`
  with Ed25519, the header's key first, a rotated key still accepted, the signature as base64, base64url or hex; a
  replay refused by the timestamp (300 s by default, `Infinity` turns it off; the signature alone never expires); a
  missing header is null, never a throw. A helper for the receiver: this server receives no webhook itself (a stdio process has no public
  URL); where `request_id`, `user_id` and `timestamp` travel is not stated by the specification.
- `ideogram_operations` and the API reference list an operation's path and query parameters.
- `ideogram_datasets` (the list, searched by name, or one dataset with its files, captions and the models trained
  from it), `ideogram_dataset_upload` (images, .txt caption sidecars and .zip archives — local paths or public https
  URLs — into an existing dataset or a new one created from a name; what was accepted and what failed, with the
  reason), `ideogram_train` (an Ideogram 4.0 or 3.0 model from a dataset of 15 to 100 images; any hyperparameter
  routes to the advanced operation, each checked by its own schema; a field the model's training does not take is
  refused by name) and `ideogram_models` (the list by scope and status, or one model with its training runs): the
  v1 endpoints the index keeps for training, curated. `train_dataset_model` is served raw. Support: curated 57 · raw
  6 · planned 64; tools/list: 23 tools.
- A dataset created by `ideogram_dataset_upload` is named first in every answer that follows (an upload error, a
  200 off the schema, a file that cannot be written), so a retry uploads into it instead of making another; a create
  answered off its schema says a dataset MAY exist. A URL's last segment is percent-decoded before it names the part
  (`red%20door.png` pairs with its caption as `red door.png`). every call with a side effect (create a dataset, upload assets, start a
  training) has one typed outcome (`sendOperation`): refused, not sent, unknown, or the answer — a refused or never-sent
  upload says "Nothing was uploaded", an unknown one "the assets MAY be in the dataset", an unknown train "a training
  MAY have started and will be billed"; the client's status-0 errors carry `details.sent` (false when the budget ended
  or the connection was refused before anything left this machine). The raw answer's file is best-effort: a directory
  that cannot be written shows the answer inline and never turns a success into an error (`rawWriteFailures` counted);
  a LISTING whose answer is neither written nor small enough to print is an error (the data is the listing). The same
  typed decision reaches every surface that sends a request with a side effect: a family tool or `ideogram_api` whose
  non-GET request fails after it left (a 5xx, a cut connection) says the operation MAY have run and be billed. A
  decoded URL segment is cut at its last slash or backslash before it names a part (`..%2F..%2Fx.png` is `x.png`).
- `ideogram_video_text`, `ideogram_video_image`, `ideogram_video_reference`: the three video families on the family
  mechanism (Seedance 2.5 by default, Seedance 2, Kling 3 Standard, MiniMax H3; each model its own fields), async
  only — a finished video is saved as mp4 (under its own 512 MiB download cap) with its measured length, resolution
  and size, never returned inline (the video tools do not advertise `inline_images`; asked anyway, the answer says it
  has no effect); a long job comes back as a generation_id for `ideogram_generation`. Audio references
  (`reference_audios`) are sent as MP3 or WAV — the one field-type rule, anchored to the specification; a start and
  an end image as parts or assets. The video families show their own sentences for the fields they share with the
  image families (a resolution is a tier and goes with the aspect ratio; references are not an edit's) through one
  lookup, `fieldTextsFor`. Rules anchored to the specification's prose: a reference-to-video model (MiniMax included)
  needs a reference image or video; `reference_images` / `reference_image_asset_identifiers`, `image` /
  `image_asset_identifier` and `end_image` / `end_image_asset_identifier` are alternatives; MiniMax takes at most 12
  references across images, videos and audio. `duration` says what an omitted value costs: Kling and MiniMax make
  5 s, Seedance picks the length and is QUOTED at its maximum (measured 2026-10-11: seedance-2-5 omitted and 30 s
  6.93 USD, 4 s 0.924, 10 s 2.31 at 720p; the dry run does not price `generate_audio`; `docs/PRICES-2026-10-11.md`
  quotes every video model at its minimum duration — Kling 3 s 0.252, Seedance 2 4 s 0.64). A saved image's line names
  its Ideogram asset id, for the `*_asset_identifier` inputs of a later call. The spec-only video edit is served raw
  behind `allow_undocumented`. Support: curated 68 · raw 7 · planned 52; tools/list: 26 tools.
- `ideogram_generation` lost its `video` input: the poll gaps within a 50 s wait (2, 3, 4.5, 6.75, 10.1, 15.2 s)
  never reach either cap, so the knob had no effect; one cap for images and video. An empty result list says "no
  image or video". A download the budget cuts names the re-collect path for videos as for images (one download loop).
- A download is checked against the kind its result promised: a video link that answers an image (a placeholder behind
  a 200) is "Not saved: Expected a video", never counted as a saved video; an image link that answers a video likewise.
  A saved image's `Asset:` line is the whole identifier (`{"asset_type": "RESPONSE", "asset_id": …}`), ready for an
  `*_asset_identifier` input. `ideogram_quote` (and `ideogram_api` with `dry_run`) says when the dry run leaves
  `generate_audio` out of the price (measured: the same quote with and without it; Ideogram: about double). A video
  entry that carries a `duration` but no `object_type` is a video (the specification leaves the type optional).
- `get_asset_reference_usage` (spec-only) is served by `ideogram_api` behind `allow_undocumented`: a spec-only
  operation of a curated family is raw, as the undocumented reframe models are. Support: curated 47 · raw 5 ·
  planned 75. tools/list: 19 tools.
- Twelve single-operation tools (`src/tools/commercial.ts`) on the family mechanism — a `FamilyToolSpec` may name one
  operation: no `model` input, the operation's own fields, the same checks (schema, the shared rules, `private`
  defaulting to true), the same request and result shaping. The documented commercial tools `ideogram_ad_localizer`,
  `ideogram_ad_resizer`, `ideogram_ad_variations`, `ideogram_colorways`, `ideogram_ghost_mannequin`,
  `ideogram_material_swap`, `ideogram_model_pose_variants`, `ideogram_sketch_to_render` (generations: accepted, waited
  for, saved; `ideogram_quote` prices the five that offer a dry run — measured 2026-10-11: ad resizer 0.1025 USD,
  colorways 0.0717, material swap 0.0798; ad localizer and ghost mannequin answered "not available to this account"
  on the test key), and the v1 utilities `ideogram_magic_prompt` (the JSON prompt printed), `ideogram_layerize_logos`
  (the base image saved, the detected layers listed with the reference each matched), `ideogram_provenance` (the
  record printed) and `ideogram_snap_mask` (the operation answers the mask as image/png: saved as any image is, under
  the image cap and types — `callToFile`; a 5xx says the request MAY have run, never resent). The `image` /
  `image_asset_identifier` rule reaches colorways and material swap (their prose: "Provide exactly one of").
  Support: curated 80 · raw 47 · planned 0 · unsupported 73 — a v1-only operation of a curated family (the v1 model
  variants, the webhook JWKS) and every spec-only or customer-specific tool and workflow run through `ideogram_api`
  (`allow_undocumented` where unlisted). tools/list: 38 tools, 132 254 bytes (the budget is 136 KB from this step;
  the twelve tools with their field sentences cost 34 KB). An operation's `async` kind is read from its answer: a
  200 that is a generation id with at most the job's own facts (time, status, seed, the size a reframe will make) is a
  job; one that NAMES a generation beside facts of its own (provenance verify) is an answer, never polled — the kinds
  of every exposable operation are pinned by a test. The facts carry `responseMedia` (json · image · none). The tool
  family shows its own sentences for the shared fields (aspect ratios with a colon, three quality tiers, logo
  references); the rules anchored to its prose: masks / mask_asset_identifiers, materials / material_asset_identifiers
  and garment_images / garment_asset_identifiers are alternatives, colors are paired with the masks, materials are one
  or one per mask, at most 10 logo references; pose variants, sketch to render and ghost mannequin need their source
  (the one source rule, named per operation). A single-operation tool describes a quote only where the operation
  offers a dry run; magic prompt says the aspect ratio the model picked; logo layers are listed as layers; the snap
  mask answer can be returned inline and takes no wait; a file answer whose write fails is "the operation ran and
  answered; the file is lost here", never "may have run"; the file answer goes through call()'s send loop (a 429 is
  retried as everywhere). The rules the raw-served operations state in their prose are enforced before any request:
  exactly one of masks / mask_asset_identifiers and of materials / material_asset_identifiers (both AND neither
  refused), the person and the garments of virtual try-on, exactly one of text_prompt / json_prompt on the six v1
  Ideogram 4 generations, image / image_asset_identifier on the text layerizer, at most 15 garment photos on ghost
  mannequin; the one source rule names model swap's and precise masked edit's source and the v1 edit's `image_urls`,
  and says only the fields the operation has (snap mask takes no asset). A tool may carry its own field sentences
  (`FamilyToolSpec.fieldTexts`: magic prompt's aspect ratios take an x, snap mask's image takes no asset); a tool whose
  operation is no job (magic prompt, provenance, logos, snap mask) takes no `wait_s`; snap mask's answer is said as
  what it is (white = the object: as is for remove object, whose mask takes white as the region to remove, inverted for
  inpaint, whose mask takes black). A 2xx that is no file of the kind, or over the cap, keeps the save's own typed
  error ("the operation ran and answered, with no file this server keeps"); anything else — a failed write, a cut
  connection, the budget's end mid-body — is a lost answer ("sending it again runs it again"). The
  body probe reads its optional top-level fields as unknown, so a body of another shape is never turned into a
  record. `responseMedia` knows `video` too.

- `ideogram_precise_edit` (Ideogram 4.5: the image, an optional mask, up to four `reference_images` or
  `reference_image_asset_identifiers`, `context_window`), `ideogram_remove_background` and `ideogram_remove_object`
  (ideogram-1), `ideogram_layerize` (Ideogram 3.0: the text-free base image is saved, the detected text blocks are
  returned as JSON; `font_candidate_files` are sent as fonts — .ttf, .otf, .woff, .woff2 — and refused as images, and
  an image is refused as a font). Each is priced by `ideogram_quote` and collected by `ideogram_generation` like any
  other; the four were reachable through `ideogram_api` only in 2.0.0.
- The rules the specification states in prose for these operations, refused before any request (`src/spec/overlay.ts`,
  each anchored to its phrase): references by reference need the edited image by reference and no mask; a mask leaves
  room for three reference images; `context_window` needs the image as a file and `"auto"` needs a mask; remove object
  needs its source and its mask.
- A `layered` payload in the lifecycle: a `layerized_image` / `layerized_design.generation` entry of a generation is
  shown as its base image (saved, or withheld by the safety check), the design's own link and editable page when the
  API gives them, and its text blocks — never as a raw record.
- `private` is a field of every curated tool whose model takes it, and is sent as `true` unless the caller sets it:
  on remove background, replace background and the `auto` models an omitted `private` follows the plan's setting,
  public when the plan has none (the other operations default to private) — a server on an API key never publishes to
  Ideogram's public feed unless asked. `ideogram_api` sends what the caller gave, as before. (Opus cross-review X1.)
- A curated tool refuses a call without a source image (image, images or an asset identifier; every family but
  generate) before the schema and before any request, and checks the body against the schema of the format it is
  sent in — a call without a file goes as JSON, whose schema may require what the multipart one leaves optional (X3, X4).
- Three more rules from the prose: `reference_images` and `reference_image_asset_identifiers` are alternatives (the
  files would be ignored); `context_window`'s explicit region is four whole numbers, max above min, each side at least
  256 px, aspect ratio within 1:6 and 6:1, at most 4 194 304 pixels; `font_candidate_files` takes at most 5 (X5, X6, X9).

### Changed

- tools/list carries 16 tools; a definition shorter than its `$ref` is inlined (lossless, 1.3 KB; an inlined
  definition is walked again and a definition is dropped only when nothing refers to it any more), and the advertised
  schema budget is 80 KB measured (73 582 bytes over a real session on 2026-10-10, `private` included; the 64 KB of
  2.0.0 was the estimate before step 1 — `test/budget.test.mjs`, design note section 5).
- Verified on the live API on 2026-10-10 (0.07 USD): a precise edit (4.5, `very_low`) and a remove background run
  through acceptance, poll and download; the remove-background result is listed as an image without prompt or seed
  and saved like any image (`test/tools.test.mjs` pins the shape).
- `ideogram_api`'s refusal of a planned operation names "this release", not a version.
- The plan's order after step 2 (design note section 8, operator decision 2026-10-10): custom-model training (v1)
  before video, the commercial tools last; step 1's second change (not this one) brings inline image content and URL
  input, opt-in, for clients without file access.
- `docs/COMPETITION-2026-10-01.md`: the official MCP page names 12 tools (`generate_image` and
  `get_images_by_collection_id` were missing from the list).

- `scripts/spec-gen/`: js-yaml 4.3.2 through an exact `overrides` entry — the nested 4.2.0 openapi-ts' ref-parser pinned
  carried GHSA-52cp-r559-cp3m, GHSA-5p4m-2wfm-xmqj and GHSA-2883-xcg3-v3hh (three high Dependabot alerts at the 2.0.0
  release); the lockfile regenerated under the override (`npm ls js-yaml`: one 4.3.2); CI audits that lockfile (#38).

## [2.0.0] - 2026-10-09

The server moves to Ideogram's v2 API and is built from its OpenAPI specification: every image model the platform
sells through an API key is reachable, priced before a call, and collected by id when it runs long
(`docs/DESIGN-ideogram-v2.md`, `docs/adr/0001-openapi-snapshot-as-the-source-of-truth.md`).

### Added

- `spec/openapi.json`: the specification snapshot of 2026-10-07 (200 operations), classified by one rule into
  documented 66 / spec_only 20 / v1_only 41 / legacy 32 / internal 9 / bearer_only 32; the types and zod schemas
  generated from it (`src/generated/`, `@hey-api/openapi-ts`), regenerated and compared in CI.
- `model` on every family tool, with the exact fields of each model (one variant per model in the advertised schema).
  `ideogram_generate` reaches 18 models: auto, Ideogram 4.5, 4.0 (+ custom model, transparent), 3.0 (+ character,
  custom model, transparent), 2a, 2.0, GPT Image 2 / 2.5 Flare / 2.5 Sunburst, Nano Banana 2 / Pro, P-Image, Z-Image.
  Remix adds Ideogram 4.0 and auto; reframe Nano Banana 2; replace background GPT Image 2; upscale the Topaz models,
  Nano Banana Pro and auto; describe Ideogram 4.0 (a structured JSON prompt). A field the chosen model does not take is
  refused, naming the models that take it.
- `ideogram_inpaint` (the v2 name of `ideogram_edit`, which stays as its alias through 2.x).
- `ideogram_quote`: the price of exactly the call a tool would make, from the API's own `dry_run` (USD and credits as
  decimal strings, exact or an estimate with its upper bound; nothing generated or billed). Operations without
  `dry_run` (describe) are refused locally — a quote request could run them.
- `ideogram_generation`: collect a generation by id. Every generation is sent asynchronously and returned at
  acceptance; the tool waits up to `wait_s` (default 45, at most 50 — the MCP client times out at 60) and otherwise
  answers with the id.
- `ideogram_operations` (discovery) and `ideogram_api`: any operation this release serves, by id, with its path,
  query, header and body parameters checked against the operation's generated schemas and the reviewed constraints;
  undocumented operations need `allow_undocumented: true`; legacy, internal and Bearer-only operations are refused.
- Typed 402 / 429 errors (`reject_reason` and what to do about it, `Retry-After`, the in-flight limit).
- A weekly drift check of the live specification (`scripts/spec-pull.mjs`, `.github/workflows/spec-drift.yml`): one
  issue, updated, never a failed build.
- `docs/API-REFERENCE.md` generated from the snapshot (family × model × fields).

### Changed

- Every call goes to `/v2/…`; images are downloaded by streaming to disk with a byte counter (50 MB cap) instead of
  buffering whole bodies.
- Upload limits are each operation's own, as the specification states them (describe 10 MB, remix 50 MB, 4.5's
  images 25 MB × 5, …), checked before any file is read ("MB" read as decimal megabytes); JPEG, PNG and WebP, the types the specification names.
- A request is sent again only when it never left the machine or the API rejected it with 429; a 5xx, a timeout or a
  reset after sending is reported, never repeated (one tool call never creates two billed jobs). Polls and downloads
  (GET) keep retrying network failures, 429 and 5xx.
- One budget per tool call: 55 s (the MCP client's 60 s minus a margin), ended earlier by the caller's cancellation;
  every attempt, retry sleep (Retry-After included), poll and download of the call is judged against what remains, so
  nothing of a call outlives its caller — a POST is resent only with time for an attempt as long as the rejected one,
  a cut download is listed as not saved beside the generation id (typed `CALL_TIMEOUT` / `CANCELLED`), and
  `ideogram_api` refuses `async: false` (a synchronous result this server could not wait for).
- A cut attempt is typed by construction (review rounds 3–6 of #36, two recorded step-backs): one timer per bound — the
  budget's own signal alone when it is the shorter bound, so no second timer races the same instant — and a poll the
  wait cuts in flight is a clean Pending (collect it with `ideogram_generation`), never "the last poll failed".
- A 2xx body the specification's schema rejects is reported as a contract mismatch with the generation id, never as a
  success.

### Migration from 1.x

The 1.x tool names keep working; a 1.x call is mapped and the result says what was mapped.

| 1.x | 2.0.0 |
|---|---|
| `ideogram_generate` default (Ideogram 3.0) | the same model, `ideogram-3` (cost-neutral; `ideogram-4-5` is the newest) |
| `model: "3.0"` / `"4.0"` | `ideogram-3` / `ideogram-4` (aliases through 2.x) |
| `rendering_speed: "TURBO" \| "DEFAULT" \| "QUALITY"` | lowercase on the models that take `rendering_speed` (Ideogram 2.x, 3.x, 4.0); `quality: "low" \| "medium" \| "high"` on those that take `quality` (Ideogram 4.5, GPT Image 2.5, P-Image) |
| `rendering_speed: "FLASH"` | refused where `rendering_speed` is taken (v2 has no FLASH); `quality: "very_low"` where `quality` is (GPT Image 2.5 has no `very_low`: refused there by its schema) |
| `magic_prompt`, `style_type` uppercase; `color_palette.name: "EMBER"` | lowercase (`auto`, `realistic`, `ember`) |
| `ideogram_edit` | `ideogram_inpaint` (the alias stays through 2.x) |
| `ideogram_describe` `describe_model_version: "V_3"` | `model: "ideogram-3"`; `"V_2"` is refused (no v2 model) |
| `character_reference_image` (one file) on generate / remix / edit | `model: "ideogram-3-character"` with `character_reference_images` |
| `custom_model_uri` on generate | `model: "ideogram-3-custom-model"` or `"ideogram-4-custom-model"` |
| `ideogram_upscale` (default model `auto`) `prompt` / `detail` | taken by other upscale models (`prompt`: nano-banana-pro, topaz-bloom-2, topaz-redefine; `detail`: topaz-redefine) — refused on auto, naming them |
| `ideogram_upscale` `resemblance` / `magic_prompt` | no v2 upscale model takes them: refused; `upscale_factor` sets the size |
| `ideogram_replace_background` `magic_prompt` / `seed` | not taken by v2's replace-background models: refused by name |
| `ideogram_generate` with model 4.0 refusing 3.0 fields | each model's own fields, refused naming the models that take them |

`webhook_url`, `private` and `target_collection_id` are reachable through `ideogram_api`; the curated tools poll and
save locally instead.

### Removed

- The v1 client, the hand-written schemas of the 1.x tools and their endpoint tests.

## [1.2.1] - 2026-10-06

### Added

- `.github/workflows/mcp-registry.yml` keeps the official MCP Registry in step with the releases: every run (at a
  release, at the end of the Release workflow, daily, by hand) publishes each of the last 10 releases that npm
  serves and the registry lacks, oldest first — the `server.json` of its tag with the default branch's description
  (GitHub Actions OIDC, no secret; `mcp-publisher` pinned by version and sha256). The registry listed an old version
  of this server; the next run lists the missing ones.

### Fixed

- `server.json` `description` within the registry's 100-character limit (the registry refused the longer one).

### Security

- `@modelcontextprotocol/sdk` 1.32.0 (was 1.30.1), past GHSA-6qxp-vccf-f47h (fixed in 1.31.0: the SDK's OAuth client
  could send credentials to an authorization server the MCP server chose). This server runs over stdio and imports only
  the SDK's server side, so it never used that client; the bump clears `npm audit`.

## [1.2.0] - 2026-10-01

A comparison with Ideogram's own MCP server and the current API (`docs/COMPETITION-2026-10-01.md`).

### Added

- Style controls on `ideogram_generate` (3.0), `ideogram_edit` and `ideogram_remix`: `style_reference_images` (1-3 files),
  `character_reference_image` with an optional `character_reference_mask`, `style_codes` (1-8), `style_preset` and
  `color_palette` (a preset name or 1-10 explicit colours with weights, never both) on all three; an exact `resolution`
  (one of the 69 sizes, not with `aspect_ratio`) on generate and remix; `custom_model_uri` and
  `enable_copyright_detection` on generate — each endpoint gets exactly the parameters its documentation lists, sent
  under the API's field names (a list as repeated fields, the palette as one `application/json` part as the OpenAPI
  spec declares — a live probe on 2026-10-01 accepted it; the tests stub `fetch`). The three tools' input schemas
  are strict: a parameter an endpoint does not take (an exact `resolution` on edit) is refused by name, never
  silently dropped. Every file
  counts against the 50 MB request limit, checked with `stat` before any file is read. Tests pin the encoding, the
  per-endpoint fields and the refusals on all three endpoints.
- `ideogram_generate` with `model: "4.0"` posts to `/v1/ideogram-v4/generate` (`text_prompt`, `resolution`,
  `rendering_speed` except `FLASH`, `enable_copyright_detection`); a 3.0-only parameter given with 4.0 is refused by
  name, never dropped. A live probe on 2026-10-01 returned the documented shape (`response_type`, `created`,
  `data[].url/prompt/resolution/is_image_safe/seed`), which the response schema accepts.

### Changed

- README and `docs/API-REFERENCE.md` said "Ideogram 4.x uses the v2 API": the v1 API has the `ideogram-v4` endpoints too.
  The v2 API (Ideogram 4.5, Precise Edit, async jobs, usage) is still not called.

## [1.1.0] - 2026-10-01

An audit of the npm page (2026-10-01, every claim checked against the code and Ideogram's documentation).

### Changed

- `ideogram_edit` posts to `/v1/ideogram-v3/inpaint`: Ideogram marks `/v1/ideogram-v3/edit` "Legacy: use inpaint instead. This endpoint will be removed in a future release" — same image, mask and prompt fields, same response. A test with a fake `fetch` pins the endpoint.
- The per-image cap is 25 MB, Ideogram's documented maximum (it was 10 MB, called an API limit); the error names the real limit. A test pins both sides of the cap. `ideogram_edit` refuses image + mask at or over Ideogram's 50 MB request limit before uploading anything. A timed-out POST is no longer retried: the server may have accepted and billed it, and the multipart body (now up to 50 MB) would be sent again; connection failures and 429/5xx are retried as before, and a timed-out image download (an idempotent GET) still is. The pair is measured with `stat` before either file is read, with 64 KB reserved for the multipart overhead. The `NETWORK_ERROR` message names the failure (`TimeoutError`, `TypeError`).
- Every public claim says what the code does: Ideogram 3.0 through the v1 API (Ideogram 4.x and the v2 API are not used; the v1 API keeps working with no announced sunset); the describe and upscale endpoints named as such; `style_type` defaults to GENERAL on the API side (the descriptions said AUTO); `num_images` and `seed` in every tool except `describe`; `describe_model_version`, `negative_prompt`, upscale's `prompt` and `image_weight` documented; API keys at ideogram.ai/platform (the old manage-api link answers 403); Node.js ≥ 22 stated; the `ideogram-mcp` command and a `claude mcp add` one-liner; `npm test` and `npm run typecheck` in Development; the mask has no "10 % black" rule; SECURITY.md labels the review history (1.0.0, April 2026) and says a symlinked parent directory is followed and that any readable image path the model names may be uploaded; "zero-trust" and "flagship" dropped; the npm and MCP registry descriptions agree.
- `package.json` names the repository as `git+https://…` — the form npm publishes, so a publish prints no auto-correction.

## [1.0.4] - 2026-09-29

### Changed

- Runtime dependencies: `@modelcontextprotocol/sdk` 1.30.1 (was 1.30.0) and `zod` 4.6.5 (was 4.3.6).
- Releases are staged on npm instead of published directly: the release workflow runs `npm stage publish`
  (Trusted Publishing, provenance), and a version becomes public only when a maintainer approves it on
  npmjs.com with two-factor authentication; the workflow pins npm 11.20.0 for it (staged publishing needs 11.15.0+).
- The README opens with the Quantum Media Technologies wordmark and closes with a "Made by" line, both linking to www.qmediat.io/open-source; `package.json` `homepage` points there (`author` already carried the company line).
- Development: the project builds with TypeScript 7 (the native compiler). The published JavaScript is byte-identical
  to 1.0.3; the type declarations describe the same types (only the order of union members and properties and the
  quote style differ) and the source maps are regenerated. The TypeScript 7 npm package ships only `tsc` — no
  `tsserver` and no JavaScript API — so an editor set to use the workspace TypeScript version cannot load it from
  `node_modules`; use the editor's bundled one.
- The release workflow checks that `CHANGELOG.md` has a section for the version, asks npm once whether the version
  is already public and stops on any answer other than yes or no (a registry error used to read as "not public"),
  runs an npm pinned by version and by the sha512 of its tarball, and names a failed stage in the run summary.

## [1.0.3] - 2026-09-23

### Security
- Lockfile refresh closes all 45 open Dependabot advisories (9 high; all transitive dependencies of the MCP SDK):
  `hono` 4.13.8, `fast-uri` 3.1.8, `qs` 6.16.0, `body-parser` 2.3.0, `ip-address` 10.7.2. `npm audit` reports
  0 vulnerabilities. `@modelcontextprotocol/sdk` is pinned to 1.30.0, the version this release was tested with;
  `zod` stays at 4.3.6. The advisories sit in transitive dependencies under the SDK's caret ranges, so a project
  that already has this package in its lockfile keeps its old tree until it runs `npm update` (or `npm audit fix`);
  a fresh install gets the refreshed tree.
- CI now typechecks, runs the smoke test and refuses a build with a known high-severity advisory in the shipped
  dependency tree (`npm audit --omit=dev --audit-level=high`); the CI token is read-only.
- The publish workflow verifies that the release tag equals the `package.json` version before publishing and runs
  the same audit gate.
- Dependabot configuration (`.github/dependabot.yml`): weekly grouped npm updates and GitHub Actions updates.
- Dependabot security updates and GitHub private vulnerability reporting are enabled on the repository;
  `SECURITY.md` points to the private reporting form first.

### Fixed
- The server advertised `version: 1.0.2` in `serverInfo` regardless of the package version; it now reads the
  version from `package.json`, and the smoke test asserts the two agree.
- The publish workflow accepted a release tag without the `v` prefix; the contract is `v<version>`.
- Starting without `IDEOGRAM_API_KEY` printed a serialized Zod issue list naming `apiKey`; it now prints
  `Configuration error: IDEOGRAM_API_KEY is required` (found by the new smoke test).

### Added
- `npm test` (builds first): a stdio smoke test on Node's built-in runner — the built server completes the MCP
  handshake, advertises the package version and lists its seven tools; it refuses to start without
  `IDEOGRAM_API_KEY`. Every request has a 10 s deadline and is rejected if the server exits. No new dependency.

## [1.0.2] - 2026-04-05

### Added
- MCP Registry support: `server.json` and the `mcpName` field (`io.github.qmediat/ideogram-mcp`).
- GitHub Actions: CI build on Node 22 and 24; npm publish with provenance on a GitHub Release.

## [1.0.1] - 2026-04-03

### Fixed
- Package author name; provenance removed from the local publish configuration (it requires a CI build).

## [1.0.0] - 2026-04-02

### Added
- 7 MCP tools for the Ideogram V3 API:
  - `ideogram_generate` — text-to-image generation
  - `ideogram_describe` — image-to-text description
  - `ideogram_edit` — mask-based inpainting
  - `ideogram_remix` — image transformation with style control
  - `ideogram_reframe` — outpainting to new resolutions
  - `ideogram_replace_background` — foreground-preserving background replacement
  - `ideogram_upscale` — guided image upscaling
- Security hardening: SSRF protection, symlink rejection, Content-Type validation, path traversal prevention, Zod response validation
- Retry logic with exponential backoff for 429/500/502/503/504 + network errors
- Safety filter handling (url=null images reported, not crashed)
- Parallel image downloads with `Promise.allSettled` for partial failure resilience
- Native Node.js `fetch` + `FormData` — zero HTTP dependencies

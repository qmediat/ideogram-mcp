# ADR-0002: Two published files, and the operations they no longer list

Status: accepted · Date: 2026-12-24 · Amends: [ADR-0001](./0001-openapi-snapshot-as-the-source-of-truth.md) (its
decision 1, the snapshot's source, and its consequence on the generated code's budget)

## Context

On 2026-12-24 `https://api.ideogram.ai/openapi.json` redirects to `https://developer.ideogram.ai/openapi/ideogram-api-v2.json`
("Ideogram API v2", OpenAPI 3.1, 100 operations), and Ideogram publishes a second file,
`https://developer.ideogram.ai/openapi/ideogram-api-v1.json` ("Ideogram API v1", 36 operations). The two share no
operation; they share 61 schema names, each byte-identical. The documentation index (`developer.ideogram.ai/v2/llms.txt`)
lists exactly the v2 file's 100 operations.

The snapshot of 2026-10-07 (one file, OpenAPI 3.0, 200 operations) holds 112 operations neither file lists. Asked
without a key on 2026-12-24, 18 of them answered 401 (one 403, the public webhook keys 200) while made-up paths
answered 404: their routes are there, they are only no longer published. Probed all, 9 answered 404 with the very body
a made-up path answers (the v4 design generations, the text layerizer and vectorizer tools, five mini-app routes):
their routes are gone, and the first snapshot of the two files drops them; 103 are kept. The operations both describe lost parts of
their description too: 49 request bodies lost their `application/json` variant, many bodies lost `private`,
`target_collection_id` and the asset-identifier fields, responses lost fields this server reads
(`LayerizeTextResponse.text_blocks`, `CustomModel.training_runs`), the multipart `encoding` entries are gone, and
`requestBody.required` is no longer stated. The operation ids gained a prefix (`imagesGenerate_post_…`), some a new
name (`reframe_auto`).

Following the published files alone would remove working tools (20 curated operations are unlisted: the 12 models of
the three video tools, ad localizer and variations, pose variants, sketch to render, provenance, snap mask and three of
the four training operations; 41 more the raw call serves), change what the curated tools send (JSON bodies would become multipart,
`private: true` would no longer be sent) and rename every operation `ideogram_api` is called with.

## Decision

1. **Both files are the source.** `scripts/spec-lib.mjs` names them (`SPEC_SOURCES`, one place); the import
   (`scripts/spec-import.mjs <date> v1=<file> v2=<file>`) and the drift check (`scripts/spec-pull.mjs`, which fetches
   both, or reads `--from v1=<file> --from v2=<file>`) correct them, merge them and compare. `spec/SNAPSHOT` records
   each file with its URL, the date it was read and its raw hashes, the count of unlisted operations and the merged
   normal form's hash.
2. **The merge** (`scripts/spec-merge.mjs`) unites paths and components; one `METHOD /path` in two files, or one
   component name with two contents, ends the run with exit 2 naming both files.
3. **Ids stay.** An operation keeps the id the earlier snapshot gave its `METHOD /path` — it is the name callers give
   `ideogram_api` and the overlay's rules know; a new operation takes the published id.
4. **What the published files no longer describe is kept, marked unlisted.** From the earlier snapshot:
   - every operation no published file lists, whole, with its effective security written on it (its class does not
     move), marked `x-unlisted-since: <date>`;
   - for an operation both describe: a request media type the published body lacks (marked the same way), a request
     field, a multipart `encoding` entry and `requestBody.required: true`;
   - for a schema component both name: its fields (a response field the code reads);
   - a field the earlier snapshot let a caller omit stays optional (precise edit's multipart now requires `image`; the
     asset identifier it lacks is the alternative the earlier snapshot described).
   Kept fields are listed in their schema's `x-unlisted-properties` (field → date). The listing is apart from the class
   (`Listing` in `src/spec/classify.ts`: `published` or `unlisted`, read from the mark): an unlisted operation is
   served as it was; discovery and `ideogram_api` say it is unlisted.
5. **Kept components never overwrite published ones.** What is kept takes the components it references with it. One a
   published file uses under the same name with the same content is shared; one whose name a published file uses with
   other content is copied as `<name>Unlisted`, and so is one that references a renamed one (the earlier content stays
   whole, the published one is untouched). A security scheme is named, not referenced: a kept requirement names the
   published scheme of that name (`ApiKeyAuth`), or the earlier one where no file has it (`BearerAuth`). Kept nodes of
   an OpenAPI 3.0 snapshot are written in the published files' 3.1 form (`nullable` becomes a `null` type).
6. **Every inline request body is lifted** into the component `<OperationId><Multipart|Json>Body`, so each media type's
   body has a component the generated code is read by (`src/spec/operations.ts`).
7. **Published defects are corrected before the merge**, each a named rule in `scripts/spec-corrections.mjs` with its
   evidence and its count, printed by the import: a float field written `type: string` or `[string, null]`,
   `title: float` (31 fields: 26 in v2, 5 in v1), a number default beside a string enum that holds its text (1). The
   import stops (exit 2) when a rule corrects nothing any more or a float field is left written as a string.
8. **How an operation leaves.** `node scripts/spec-pull.mjs --probe` asks each unlisted operation without a key (no
   credentials, no body: nothing can run or bill): one that answers 404 with the very body a made-up path
   (`POST /v2/zz-no-such-path`) answers is removed at that snapshot update (`--write`); a 404 of another body (the
   placeholder `probe` of a path parameter naming no resource) keeps it, and nothing is removed when the made-up path
   answers otherwise or a published operation answers 404 too; one that cannot be asked is kept and counted. A published file listing it again ends its
   mark. A kept media type or field leaves when a published file describes it again (the published description wins)
   or by a reviewed change after a call shows the API refuses it: a call with a key cannot be made by the weekly job.
   The weekly drift job runs with `--probe`; its report names the added, the removed (404), the newly unlisted, the
   published again and the changed operations, and lists every unlisted one apart from the removed.

## Consequences

- The snapshot of 2026-12-24: 239 operations (136 published, 103 unlisted), 796 schemas — 52 of them `…Unlisted`
  copies, 76 with kept fields (232 fields) —, 49 kept JSON bodies; 2.3 MB. The merge is idempotent: merging the same
  files with the snapshot again gives the same bytes.
- Every curated call sends what it sent before: a call without files goes as JSON where the earlier snapshot took
  JSON, `private: true` goes where the model took it, and the multipart JSON parts are the same (the generated
  `bodies`, `jsonParts` and `requiredBody` of each earlier operation kept are unchanged). The new models carry
  only what the published files describe (Ideogram 4.6 lists no `private`).
- The generated code is 724 585 bytes (budget 800 KiB from this update, 600 KiB before: 48 more operations and the
  kept surface); tools/list over a real session is 143 318 bytes (budget 144 KiB, 136 KiB before: 21 more model
  variants in the curated families).
- An unlisted operation may stop working without a published change; the probe is the only signal the weekly job has.

## Alternatives considered

- Snapshot the published files alone: rejected — it removes working tools and renames every operation, a public
  contract change, and changes what the curated tools send.
- Keep the unlisted operations but take the published description of every shared operation as it is: rejected —
  JSON bodies, `private` and the asset identifiers would be lost from operations that take them today.
- Take the published operation ids: rejected — `ideogram_api` callers and the overlay name operations by id.
- Rename the published component on a name clash instead of the kept one: rejected — the published file is the
  current truth; the kept copy is the exception and carries the mark of being one.

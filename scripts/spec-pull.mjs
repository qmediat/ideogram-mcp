#!/usr/bin/env node
// Merges the files Ideogram publishes (SPEC_SOURCES in scripts/spec-lib.mjs) with the committed snapshot, as
// spec-import does, and compares the result with the snapshot on the operations this server may expose (classes
// documented, spec_only, v1_only — src/spec/classify.ts): an operation added, removed, no longer published (kept,
// unlisted), published again, or changed in itself or in any schema it references. Prints the list as Markdown.
//   node scripts/spec-pull.mjs                                       fetch both published files
//   node scripts/spec-pull.mjs --from v1=<file> --from v2=<file>     read downloaded copies instead
//   ... --probe   ask every operation the published files do not list, without a key: one that answers 404 with the
//                 body a made-up path answers is removed (none when a published operation answers 404 too), any other
//                 answer keeps it, one that cannot be asked is kept and counted (docs/adr/0002)
//   ... --write   when it differs, also replace spec/openapi.json and spec/SNAPSHOT
// Exit 0: no drift. Exit 1: drift (the list is on stdout). Exit 2: a published file could not be read or merged.
// The build never depends on this: the weekly workflow opens or updates one issue with the list.
import { readFileSync } from "node:fs";
import { UNLISTED_MARK } from "../src/spec/classify.ts";
import {
  componentOf,
  normalizeSpec,
  operationMap,
  readSnapshot,
  referencedComponents,
  sha256,
  SPEC_PATH,
  SPEC_SOURCES,
} from "./spec-lib.mjs";
import { keptKeys, unlistedOperations } from "./spec-merge.mjs";
import { correctionLines, mergedSnapshot, sourceFiles, writeSnapshot } from "./spec-import.mjs";
import { exposedOperationKeys, SCHEMAS_KEPT } from "../openapi-ts.config.ts";

const FETCH_TIMEOUT_MS = 60_000;
const PROBE_TIMEOUT_MS = 15_000;
/** The API the operations run on (the published files' `servers`). */
const API_ORIGIN = "https://api.ideogram.ai";

async function fetchText(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.text();
}

/** The raw text of each published file, in SPEC_SOURCES order: the named copies, or fetched. */
async function readPublished(args) {
  const named = args.flatMap((arg, i) => (args[i - 1] === "--from" ? [arg] : []));
  if (named.length === 0) return Promise.all(SPEC_SOURCES.map((source) => fetchText(source.url)));
  const files = sourceFiles(named);
  return SPEC_SOURCES.map((source) => readFileSync(files.get(source.name), "utf8"));
}

/** A path no API serves, and a published operation every API serves: the two controls of the probe. */
const MISSING_PATH = "POST /v2/zz-no-such-path";
const SERVED_PATH = "GET /v2/generations/{generation_id}";

/** One keyless request (no body, no credentials: nothing can run or bill): its status and body, or null when it could
 * not be asked. */
async function ask(key) {
  const [method, path] = [key.slice(0, key.indexOf(" ")), key.slice(key.indexOf(" ") + 1)];
  try {
    const url = `${API_ORIGIN}${path.replace(/\{[^}]+\}/g, "probe")}`;
    const response = await fetch(url, { method, redirect: "manual", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    return { status: response.status, body: await response.text() };
  } catch (error) {
    console.error(`spec-pull: ${key} could not be asked (${error instanceof Error ? error.message : error}): kept`);
    return null;
  }
}

/** The operations whose route is gone: each answers 404 with the very body a path no API serves answers, while a
 * published operation answers otherwise — a 404 of the placeholder's resource, or one the whole host gives, removes
 * nothing. */
async function probe(keys) {
  const [missing, served] = [await ask(MISSING_PATH), await ask(SERVED_PATH)];
  if (!controlsHold(missing, served)) {
    console.error(`spec-pull: the controls answered ${missing?.status} and ${served?.status}: nothing removed`);
    return new Set();
  }
  const answers = [];
  for (const key of keys) answers.push([key, await ask(key)]);
  const unobserved = answers.filter(([, answer]) => answer === null).length;
  if (unobserved > 0) console.error(`spec-pull: ${unobserved} of ${keys.length} operations not asked, kept`);
  const gone = answers.filter(([, a]) => a !== null && a.status === 404 && a.body === missing.body).map(([key]) => key);
  return new Set(gone);
}

/** The made-up path answers 404 and the published operation does not: a 404 can then name a missing route. */
function controlsHold(missing, served) {
  return missing !== null && missing.status === 404 && served !== null && served.status !== 404;
}

function print(spec, value) {
  const components = [...referencedComponents(spec, value)].sort().map((name) => [name, componentOf(spec, name)]);
  return sha256(normalizeSpec(JSON.stringify({ value, components })));
}

/** One fingerprint per exposed operation (the operation without its unlisted mark, and every component it references,
 * in normal form), plus one per schema kept without a referrer (PriceQuote: every dry run answers with it). */
function fingerprints(spec) {
  const ops = operationMap(spec);
  const prints = new Map();
  for (const key of exposedOperationKeys(spec)) {
    const { [UNLISTED_MARK]: _since, ...op } = ops.get(key);
    prints.set(key, print(spec, op));
  }
  for (const name of SCHEMAS_KEPT) prints.set(`schema ${name}`, print(spec, spec.components?.schemas?.[name] ?? null));
  return prints;
}

function drift(snapshot, live) {
  const before = fingerprints(snapshot);
  const after = fingerprints(live);
  const was = unlistedOperations(snapshot);
  const now = unlistedOperations(live);
  const both = [...after.keys()].filter((key) => before.has(key));
  const unlisted = both.filter((key) => now.has(key) && !was.has(key));
  const republished = both.filter((key) => was.has(key) && !now.has(key));
  const moved = new Set([...unlisted, ...republished]);
  return {
    added: [...after.keys()].filter((key) => !before.has(key)).sort(),
    removed: [...before.keys()].filter((key) => !after.has(key)).sort(),
    unlisted: unlisted.sort(),
    republished: republished.sort(),
    changed: both.filter((key) => !moved.has(key) && before.get(key) !== after.get(key)).sort(),
    kept: [...after.keys()].filter((key) => now.has(key)).map((key) => `${key}\` since \`${now.get(key)}`),
  };
}

function report(found, snapshotDate) {
  const section = (title, keys) =>
    keys.length === 0 ? [] : [`### ${title} (${keys.length})`, "", ...keys.map((k) => `- \`${k}\``), ""];
  const files = SPEC_SOURCES.map((s) => s.url).join(", ");
  return [
    `The published specification (${files}), merged with the snapshot of ${snapshotDate}, differs from it on the operations this server may expose.`,
    "",
    ...section("Added", found.added),
    ...section("Removed (answered 404 without a key, as a made-up path does)", found.removed),
    ...section("No longer published, kept as unlisted", found.unlisted),
    ...section("Published again", found.republished),
    ...section("Changed (the operation or a schema it references)", found.changed),
    ...section("Kept as unlisted (every one, apart from the removed)", found.kept),
    "Next: `node scripts/spec-pull.mjs --probe --write`, `npm ci --prefix scripts/spec-gen && npm run spec:generate`, review the diff of `src/generated/`, the classification lists and the overlay, then `npm test`.",
  ].join("\n");
}

const hasDrift = (found) =>
  found.added.length + found.removed.length + found.unlisted.length + found.republished.length + found.changed.length >
  0;

async function main() {
  const args = process.argv.slice(2);
  const raws = await readPublished(args);
  const date = new Date().toISOString().slice(0, 10);
  const snapshot = JSON.parse(readFileSync(SPEC_PATH, "utf8"));
  const sources = SPEC_SOURCES.map((source, i) => ({ name: source.name, spec: JSON.parse(raws[i]) }));
  const drop = args.includes("--probe") ? await probe(keptKeys(snapshot, sources)) : new Set();
  const { spec: live, corrections } = mergedSnapshot(raws, { date, drop });
  for (const line of correctionLines(corrections)) console.error(`spec-pull: ${line}`);
  const found = drift(snapshot, live);
  if (!hasDrift(found)) {
    console.log("No drift: the exposed operations match the snapshot.");
    return 0;
  }
  console.log(report(found, readSnapshot().date ?? "unknown date"));
  if (args.includes("--write"))
    writeSnapshot(
      live,
      raws,
      raws.map(() => date),
      date,
    );
  return 1;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`spec-pull: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  },
);

#!/usr/bin/env node
// Corrects downloaded copies of the files Ideogram publishes (scripts/spec-corrections.mjs), merges them with the
// committed snapshot (scripts/spec-merge.mjs) and writes the result into spec/openapi.json in its normal form, recorded in spec/SNAPSHOT. Nothing is fetched or probed
// here: every operation of the snapshot the published files do not list is kept (docs/adr/0002).
// Usage: node scripts/spec-import.mjs <YYYY-MM-DD> v1=<file> v2=<file>
// Exit 2: an argument is missing, a file cannot be read, the files cannot be merged (both descriptions named), or a
// correction no longer applies or leaves a float written as a string (scripts/spec-corrections.mjs).
import { readFileSync, writeFileSync } from "node:fs";
import { isProgram } from "./is-program.mjs";
import {
  formatSnapshot,
  formatSpec,
  parseSpec,
  sha256,
  SNAPSHOT_PATH,
  sourceRecord,
  SPEC_PATH,
  SPEC_SOURCES,
} from "./spec-lib.mjs";
import { correctionProblems, CORRECTIONS, correctSpec } from "./spec-corrections.mjs";
import { mergeSpecs, unlistedOperations } from "./spec-merge.mjs";
import { SCHEMAS_KEPT } from "../openapi-ts.config.ts";

/** `name=<file>` arguments as source name → file; every source of SPEC_SOURCES must be named once. */
export function sourceFiles(args) {
  const files = new Map();
  for (const arg of args) {
    const at = arg.indexOf("=");
    if (at > 0) files.set(arg.slice(0, at), arg.slice(at + 1));
  }
  const missing = SPEC_SOURCES.filter((s) => !files.get(s.name));
  if (missing.length > 0)
    throw new Error(`name each published file: ${SPEC_SOURCES.map((s) => `${s.name}=<file>`).join(" ")}`);
  return files;
}

/** The new snapshot from the published files' raw texts (in SPEC_SOURCES order), each corrected (CORRECTIONS), and the
 * committed snapshot; `corrections`: how many nodes each correction changed in each file. */
export function mergedSnapshot(raws, { date, drop = new Set() }) {
  const earlier = JSON.parse(readFileSync(SPEC_PATH, "utf8"));
  const sources = SPEC_SOURCES.map((source, i) => ({ name: source.name, spec: parseSpec(raws[i]) }));
  const corrections = sources.map((source) => [source.name, correctSpec(source.spec)]);
  const problems = correctionProblems(sources.map((source, i) => ({ ...source, counts: corrections[i][1] })));
  if (problems.length > 0) throw new Error(problems.join("\n"));
  return { spec: mergeSpecs({ earlier, sources, date, keptSchemas: SCHEMAS_KEPT, drop }), corrections };
}

/** One line per correction: what it changed in each file; a rule that changed nothing is said as such. */
export function correctionLines(corrections) {
  return CORRECTIONS.map((rule) => {
    const counts = corrections.map(([name, byRule]) => `${name} ${byRule.get(rule.id)}`).join(", ");
    return `correction ${rule.id}: ${counts}`;
  });
}

/** Writes spec/openapi.json and spec/SNAPSHOT; `dates[i]` is the day the i-th published file was read. */
export function writeSnapshot(merged, raws, dates, date) {
  const normalized = formatSpec(merged);
  writeFileSync(SPEC_PATH, normalized);
  const record = {
    date,
    sources: SPEC_SOURCES.map((source, i) => sourceRecord(source, raws[i], dates[i])),
    unlistedOperations: unlistedOperations(merged).size,
    normalizedSha256: sha256(normalized),
  };
  writeFileSync(SNAPSHOT_PATH, formatSnapshot(record));
  return record;
}

function main() {
  const [date, ...rest] = process.argv.slice(2);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? ""))
    throw new Error("usage: node scripts/spec-import.mjs <YYYY-MM-DD> v1=<file> v2=<file>");
  const files = sourceFiles(rest);
  const raws = SPEC_SOURCES.map((source) => readFileSync(files.get(source.name), "utf8"));
  const { spec, corrections } = mergedSnapshot(raws, { date });
  const record = writeSnapshot(
    spec,
    raws,
    raws.map(() => date),
    date,
  );
  for (const line of correctionLines(corrections)) console.log(line);
  console.log(
    `spec/openapi.json: ${record.unlistedOperations} unlisted operations kept, sha256 ${record.normalizedSha256}`,
  );
}

if (isProgram(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`spec-import: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
}

// The snapshot's sources, its one normal form and its fingerprint, shared by the import and the drift check: keys
// sorted at every depth (arrays keep their order — it carries meaning in OpenAPI), two-space indentation, a final
// newline.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const SPEC_PATH = `${ROOT}spec/openapi.json`;
export const SNAPSHOT_PATH = `${ROOT}spec/SNAPSHOT`;

/** The files Ideogram publishes, in the order they are merged (docs/adr/0002-two-published-files-and-the-unlisted-operations.md).
 * `https://api.ideogram.ai/openapi.json` redirects to the v2 file. */
export const SPEC_SOURCES = [
  { name: "v1", url: "https://developer.ideogram.ai/openapi/ideogram-api-v1.json" },
  { name: "v2", url: "https://developer.ideogram.ai/openapi/ideogram-api-v2.json" },
];

/** Returns `value` with every object's keys in code-point order; arrays and scalars as they are. */
export function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== "object") return value;
  const sorted = {};
  for (const key of Object.keys(value).sort()) sorted[key] = sortKeys(value[key]);
  return sorted;
}

/** A raw specification text as an object. Throws on anything that is not a JSON object. */
export function parseSpec(rawText) {
  const parsed = JSON.parse(rawText);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("the specification is not a JSON object");
  }
  return parsed;
}

/** The normal form of a specification object. */
export function formatSpec(spec) {
  return `${JSON.stringify(sortKeys(spec), null, 2)}\n`;
}

/** The normal form of a raw specification text. */
export function normalizeSpec(rawText) {
  return formatSpec(parseSpec(rawText));
}

export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

/** The SNAPSHOT record: `key: value` lines — the snapshot's date, each source with its own date and hashes, the count
 * of the operations kept from earlier snapshots, the normal form's hash. */
export function formatSnapshot({ date, sources, unlistedOperations, normalizedSha256 }) {
  const sourceLines = sources.flatMap((s) => [
    `${s.name}.source: ${s.url}`,
    `${s.name}.date: ${s.date}`,
    `${s.name}.raw_sha256: ${s.rawSha256}`,
    `${s.name}.raw_bytes: ${s.rawBytes}`,
  ]);
  return [
    `date: ${date}`,
    ...sourceLines,
    `unlisted_operations: ${unlistedOperations}`,
    `normalized_sha256: ${normalizedSha256}`,
    "",
  ].join("\n");
}

/** One source's record for SNAPSHOT: its URL, the date it was read and the raw file's hashes. */
export function sourceRecord(source, raw, date) {
  return { name: source.name, url: source.url, date, rawSha256: sha256(raw), rawBytes: Buffer.byteLength(raw) };
}

export function readSnapshot() {
  const record = {};
  for (const line of readFileSync(SNAPSHOT_PATH, "utf8").split("\n")) {
    const at = line.indexOf(": ");
    if (at > 0) record[line.slice(0, at)] = line.slice(at + 2);
  }
  return record;
}

export const HTTP_METHODS = ["get", "post", "put", "patch", "delete"];

/** Every operation of a specification as `METHOD /path` → its operation object. */
export function operationMap(spec) {
  const map = new Map();
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    for (const [method, op] of Object.entries(item)) {
      if (op && typeof op === "object" && typeof op.operationId === "string")
        map.set(`${method.toUpperCase()} ${path}`, op);
    }
  }
  return map;
}

/** `#/components/<kind>/<name>` as [kind, name], or null. */
export function refTarget(ref) {
  const m = typeof ref === "string" ? /^#\/components\/([^/]+)\/(.+)$/.exec(ref) : null;
  return m === null ? null : [m[1], m[2]];
}

/** Every component `value` references, transitively, as "kind/name" (schemas, parameters, responses, …). */
export function referencedComponents(spec, value, seen = new Set()) {
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (node === null || typeof node !== "object") return;
    const target = refTarget(node.$ref);
    if (target !== null && !seen.has(target.join("/"))) {
      seen.add(target.join("/"));
      visit(spec.components?.[target[0]]?.[target[1]]);
    }
    for (const child of Object.values(node)) visit(child);
  };
  visit(value);
  return seen;
}

export const componentOf = (spec, key) => spec.components?.[key.split("/")[0]]?.[key.slice(key.indexOf("/") + 1)];

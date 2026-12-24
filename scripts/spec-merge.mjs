// The snapshot is the files Ideogram publishes merged into one specification, plus what the earlier snapshot described
// that no published file lists any more, kept and marked unlisted (docs/adr/0002-two-published-files-and-the-unlisted-operations.md):
//
// - united: paths and components of every published file; one `METHOD /path` in two files, or one component name with
//   two contents, is a SpecMergeError (the caller exits 2 naming both files); `openapi`, `servers` and the document's
//   `security` must be the same in every file;
// - ids: an operation keeps the id the earlier snapshot gave its `METHOD /path` (the id is the name `ideogram_api` and
//   the overlay know it by); a new operation takes the published id;
// - kept: an operation of the earlier snapshot no published file lists, whole (its effective security written on it, so
//   its class does not move); for an operation both describe, a request media type, a request field, a multipart
//   encoding and a required body the earlier snapshot described and the published file dropped; the fields of every
//   schema component both name (a response field the code reads), the variants of a discriminated oneOf paired by
//   the value they name. A field the earlier snapshot let a caller omit stays
//   optional. What is kept carries UNLISTED_MARK (an operation, a media type) or UNLISTED_PROPERTIES_MARK (a schema's
//   fields), each with the date of the snapshot that first found it unlisted;
// - components: what is kept takes the components it references with it; one a published file uses under the same
//   name with the same content is shared, one whose name a published file uses with other content is renamed
//   `<name>Unlisted` (the published one is never overwritten), and so is one that references a renamed one;
// - lifted: every inline request body schema becomes the component `<OperationId><Multipart|Json>Body`, so each
//   media type's body has a component the generated code is read by.
//
// Pure: (earlier snapshot, published files, date) → the new snapshot; nothing is read or written here.
import { isDeepStrictEqual } from "node:util";
import { UNLISTED_MARK } from "../src/spec/classify.ts";
import { operationMap, referencedComponents, refTarget } from "./spec-lib.mjs";

/** The fields of a request body that only the earlier snapshot describes: field name → the date it was first kept. */
export const UNLISTED_PROPERTIES_MARK = "x-unlisted-properties";
const RENAMED_SUFFIX = "Unlisted";
const TOP_LEVEL = new Set(["openapi", "info", "servers", "security", "tags", "paths", "components"]);
const MEDIA_SUFFIX = { "multipart/form-data": "Multipart", "application/json": "Json" };
/** Values that are data, not schemas: an example or a default is never rewritten into OpenAPI 3.1. */
const DATA_KEYS = new Set(["example", "examples", "default", "enum", "const"]);

/** Two descriptions this script will not choose between. */
export class SpecMergeError extends Error {}

const clone = (value) => structuredClone(value);

function sameValue(sources, key) {
  const [first, ...rest] = sources;
  const other = rest.find((s) => !isDeepStrictEqual(s.spec[key], first.spec[key]));
  if (other !== undefined) throw new SpecMergeError(`${key} differs between ${first.name} and ${other.name}`);
  return clone(first.spec[key]);
}

/** One named entry (a component, a tag) into `target`: the same name with other content is an error naming both files. */
function addNamed(target, owners, label, value, from) {
  const [name, entry] = value;
  if (target[name] !== undefined && !isDeepStrictEqual(target[name], entry))
    throw new SpecMergeError(`${label} ${name} differs between ${owners.get(`${label}/${name}`)} and ${from}`);
  if (target[name] === undefined) owners.set(`${label}/${name}`, from);
  target[name] = clone(entry);
}

function unitePaths(doc, owners, name, spec) {
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    const target = (doc.paths[path] ??= {});
    for (const [method, op] of Object.entries(item)) {
      const key = `${method.toUpperCase()} ${path}`;
      if (owners.has(key)) throw new SpecMergeError(`${key} is described by both ${owners.get(key)} and ${name}`);
      owners.set(key, name);
      target[method] = clone(op);
    }
  }
}

/** The published files as one document: paths and components united, tags united by name. */
function unite(sources) {
  const info = {
    title: sources.map((s) => s.spec.info?.title ?? s.name).join(" + "),
    version: [...new Set(sources.map((s) => s.spec.info?.version))].join(" + "),
  };
  const doc = { openapi: sameValue(sources, "openapi"), info, servers: sameValue(sources, "servers"), paths: {} };
  const security = sameValue(sources, "security"); // the default of every operation that states none: one for both files
  if (security !== undefined) doc.security = security;
  const owners = new Map();
  const tags = {};
  doc.components = {};
  for (const { name, spec } of sources) {
    const unknown = Object.keys(spec).filter((key) => !TOP_LEVEL.has(key));
    if (unknown.length > 0) throw new SpecMergeError(`${name}: the top-level ${unknown.join(", ")} is not merged`);
    for (const tag of spec.tags ?? []) addNamed(tags, owners, "tag", [tag.name, tag], name);
    unitePaths(doc, owners, name, spec);
    for (const [kind, entries] of Object.entries(spec.components ?? {})) {
      const target = (doc.components[kind] ??= {});
      for (const entry of Object.entries(entries)) addNamed(target, owners, `components/${kind}`, entry, name);
    }
  }
  doc.tags = Object.values(tags);
  return doc;
}

function nullable(node) {
  if (typeof node.nullable !== "boolean") return node;
  const { nullable: isNullable, ...rest } = node;
  if (!isNullable) return rest;
  if (typeof rest.type === "string") {
    const withNull = Array.isArray(rest.enum) && !rest.enum.includes(null) ? { enum: [...rest.enum, null] } : {};
    return { ...rest, type: [rest.type, "null"], ...withNull };
  }
  const { description, default: fallback, ...shape } = rest;
  const kept = {
    ...(description === undefined ? {} : { description }),
    ...(fallback === undefined ? {} : { default: fallback }),
  };
  return { anyOf: [shape, { type: "null" }], ...kept };
}

function exclusiveBounds(node) {
  for (const [flag, bound] of [
    ["exclusiveMinimum", "minimum"],
    ["exclusiveMaximum", "maximum"],
  ]) {
    if (typeof node[flag] !== "boolean") continue;
    if (node[flag] && typeof node[bound] === "number") {
      node[flag] = node[bound];
      delete node[bound];
    } else delete node[flag];
  }
  return node;
}

/** A node of an OpenAPI 3.0 document in the 3.1 form the published files use: `nullable` becomes a "null" type, a
 * boolean exclusive bound a number. */
export function toOpenApi31(node) {
  if (Array.isArray(node)) return node.map(toOpenApi31);
  if (node === null || typeof node !== "object") return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) out[key] = DATA_KEYS.has(key) ? value : toOpenApi31(value);
  return exclusiveBounds(nullable(out));
}

/** A copy of a node of the earlier snapshot, in the published files' OpenAPI version; its references are rewritten later. */
function retainNode(ctx, value) {
  const node = ctx.convert ? toOpenApi31(clone(value)) : clone(value);
  ctx.nodes.push(node);
  return node;
}

function resolveSchema(spec, schema) {
  const target = refTarget(schema?.$ref);
  return target === null ? schema : spec.components?.[target[0]]?.[target[1]];
}

/** A body schema's fields, required names and kept-field marks, through `$ref` and `allOf`. */
function objectView(spec, schema) {
  const resolved = resolveSchema(spec, schema) ?? {};
  const own = {
    properties: resolved.properties ?? {},
    required: resolved.required ?? [],
    marks: resolved[UNLISTED_PROPERTIES_MARK] ?? {},
  };
  return (resolved.allOf ?? [])
    .map((part) => objectView(spec, part))
    .reduce(
      (a, b) => ({
        properties: { ...a.properties, ...b.properties },
        required: [...a.required, ...b.required],
        marks: { ...a.marks, ...b.marks },
      }),
      own,
    );
}

/** The earlier multipart encoding of every field the published media type declares none for. */
function keptEncoding(ctx, before, now, fields) {
  const kept = Object.entries(before ?? {}).filter(([name]) => fields.has(name) && now?.[name] === undefined);
  if (kept.length === 0) return null;
  return { ...now, ...Object.fromEntries(kept.map(([name, entry]) => [name, retainNode(ctx, entry)])) };
}

/** The published body schema with the fields only the earlier snapshot describes, and its `required` without a field
 * the earlier snapshot let a caller omit. */
function withKeptFields(ctx, schema, was, missing) {
  const optional = new Set(Object.keys(was.properties).filter((name) => !was.required.includes(name)));
  const required = (schema.required ?? []).filter((name) => !optional.has(name));
  const properties = { ...schema.properties };
  const marks = {};
  for (const name of missing) {
    properties[name] = retainNode(ctx, was.properties[name]);
    marks[name] = was.marks[name] ?? ctx.date;
  }
  const { required: _required, [UNLISTED_PROPERTIES_MARK]: _marks, ...rest } = schema;
  return {
    ...rest,
    properties,
    ...(required.length > 0 ? { required } : {}),
    ...(missing.length > 0 ? { [UNLISTED_PROPERTIES_MARK]: marks } : {}),
  };
}

function keepMedia(ctx, body, media, before) {
  const node = retainNode(ctx, before);
  node[UNLISTED_MARK] ??= ctx.date;
  (body.content ??= {})[media] = node;
}

/** One media type of an operation both describe: kept whole when the published body lacks it, else its fields and
 * encodings merged. */
function mergeMedia(doc, ctx, body, media, before) {
  const now = body.content?.[media];
  if (now === undefined) {
    keepMedia(ctx, body, media, before);
    return;
  }
  const schema = resolveSchema(doc, now.schema) ?? {};
  if (schema.allOf !== undefined) throw new SpecMergeError(`a published ${media} body built with allOf is not merged`);
  const was = objectView(ctx.earlier, before.schema);
  const missing = Object.keys(was.properties).filter((name) => schema.properties?.[name] === undefined);
  const merged = withKeptFields(ctx, schema, was, missing);
  const encoding = keptEncoding(ctx, before.encoding, now.encoding, new Set(Object.keys(merged.properties ?? {})));
  if (encoding !== null) now.encoding = encoding;
  const same = missing.length === 0 && isDeepStrictEqual(merged.required, schema.required);
  if (!same) now.schema = merged;
}

/** An object schema with the fields only its earlier form describes, or null when it lacks none. */
function keptObject(ctx, schema, before, label) {
  if (schema?.properties === undefined) return null;
  const was = objectView(ctx.earlier, before);
  const missing = Object.keys(was.properties).filter((field) => schema.properties[field] === undefined);
  if (missing.length === 0) return null;
  if (schema.allOf !== undefined) throw new SpecMergeError(`${label}: a schema built with allOf is not merged`);
  return withKeptFields(ctx, schema, was, missing);
}

/** The value a variant of a discriminated `oneOf` names in the discriminator's property. */
function variantValue(spec, variant, property) {
  const values = resolveSchema(spec, resolveSchema(spec, variant)?.properties?.[property])?.enum;
  return Array.isArray(values) && values.length === 1 ? values[0] : undefined;
}

/** A discriminated `oneOf` both describe: each published variant paired with the earlier one that names the same
 * discriminator value (the generation lookup's image, video, design entries), its kept fields added. */
function keepVariantFields(doc, ctx, name, schema, before) {
  const property = schema.discriminator?.propertyName;
  if (property === undefined || !Array.isArray(schema.oneOf) || !Array.isArray(before.oneOf)) return;
  const named = before.oneOf.map((v) => [variantValue(ctx.earlier, v, property), v]);
  const earlier = new Map(named.filter(([value]) => value !== undefined)); // a variant naming no single value pairs with none
  schema.oneOf = schema.oneOf.map((variant) => {
    const value = variantValue(doc, variant, property);
    const was = value === undefined ? undefined : earlier.get(value);
    const target = refTarget(variant.$ref);
    const label = `components/schemas/${name} (${variantValue(doc, variant, property)})`;
    const merged = was === undefined ? null : keptObject(ctx, resolveSchema(doc, variant), was, label);
    if (merged === null) return variant;
    if (target === null) return merged;
    doc.components[target[0]][target[1]] = merged;
    return variant;
  });
}

/** For every schema component both the earlier snapshot and a published file name: the fields only the earlier one
 * describes (a response the code reads, a JSON request body), as in a request body; a discriminated `oneOf` per
 * variant. */
function keepComponentFields(doc, ctx) {
  for (const [name, schema] of Object.entries(doc.components.schemas ?? {})) {
    const before = ctx.earlier.components?.schemas?.[name];
    if (before === undefined) continue;
    keepVariantFields(doc, ctx, name, schema, before);
    const merged = keptObject(ctx, schema, before, `components/schemas/${name}`);
    if (merged !== null) doc.components.schemas[name] = merged;
  }
}

/** For every operation both the earlier snapshot and a published file describe: what its earlier request body had. */
function keepRequestSurface(doc, ctx, earlierOps) {
  for (const [key, op] of operationMap(doc)) {
    const before = earlierOps.get(key)?.requestBody;
    if (before === undefined) continue;
    if (op.requestBody === undefined) {
      op.requestBody = retainNode(ctx, before);
      op.requestBody[UNLISTED_MARK] ??= ctx.date;
      continue;
    }
    if (before.required === true) op.requestBody.required ??= true; // the published files leave it unstated
    for (const [media, entry] of Object.entries(before.content ?? {}))
      mergeMedia(doc, ctx, op.requestBody, media, entry);
  }
}

/** Every operation of the earlier snapshot no published file lists and the caller does not drop, kept whole. */
function keepOperations(doc, ctx, earlierOps, drop) {
  const published = operationMap(doc);
  for (const [key, op] of earlierOps) {
    if (published.has(key) || drop.has(key)) continue;
    const [method, path] = [key.slice(0, key.indexOf(" ")), key.slice(key.indexOf(" ") + 1)];
    const kept = retainNode(ctx, op);
    if (kept.security === undefined && ctx.earlier.security !== undefined) kept.security = clone(ctx.earlier.security);
    kept[UNLISTED_MARK] ??= ctx.date;
    (doc.paths[path] ??= {})[method.toLowerCase()] = kept;
    ctx.operations.push(kept);
  }
}

/** The components referenced by what is kept that must take a new name: a published file uses the name with other
 * content, or the component references one that does. */
function renamedComponents(doc, ctx, keys) {
  const earlierForm = (value) => (ctx.convert ? toOpenApi31(value) : value);
  const content = new Map(keys.map((key) => [key, earlierForm(componentAt(ctx.earlier, key))]));
  const differs = new Set(
    keys.filter(
      (key) => componentAt(doc, key) !== undefined && !isDeepStrictEqual(componentAt(doc, key), content.get(key)),
    ),
  );
  const renamed = new Set(differs);
  for (const key of keys) {
    if (componentAt(doc, key) === undefined || renamed.has(key)) continue;
    if ([...referencedComponents(ctx.earlier, content.get(key))].some((ref) => differs.has(ref))) renamed.add(key);
  }
  return new Map([...renamed].map((key) => [key, `${key.slice(key.indexOf("/") + 1)}${RENAMED_SUFFIX}`]));
}

function componentAt(spec, key) {
  return spec.components?.[key.slice(0, key.indexOf("/"))]?.[key.slice(key.indexOf("/") + 1)];
}

function rewriteRefs(nodes, renamed) {
  const seen = new Set();
  const visit = (node) => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    const target = refTarget(node.$ref);
    const name = target === null ? undefined : renamed.get(target.join("/"));
    if (name !== undefined) node.$ref = `#/components/${target[0]}/${name}`;
    Object.values(node).forEach(visit);
  };
  nodes.forEach(visit);
}

/** Every component what is kept references, shared, copied under its name, or copied under its new name. */
function copyKeptComponents(doc, ctx) {
  const keys = [...ctx.nodes.reduce((seen, node) => referencedComponents(ctx.earlier, node, seen), new Set())].sort();
  const renamed = renamedComponents(doc, ctx, keys);
  for (const key of keys) {
    const kind = key.slice(0, key.indexOf("/"));
    const name = renamed.get(key) ?? key.slice(kind.length + 1);
    if (componentAt(doc, key) !== undefined && !renamed.has(key)) continue; // the published one, the same content
    if (doc.components[kind]?.[name] !== undefined)
      throw new SpecMergeError(`components/${kind}/${name} is published: the kept ${key} cannot take that name`);
    (doc.components[kind] ??= {})[name] = retainNode(ctx, componentAt(ctx.earlier, key));
  }
  rewriteRefs(ctx.nodes, renamed);
}

/** A security scheme is named, not referenced: a kept requirement names the published scheme of that name, or the
 * earlier one when no published file has it. */
function copyKeptSecuritySchemes(doc, ctx) {
  const names = new Set(ctx.operations.flatMap((op) => (op.security ?? []).flatMap(Object.keys)));
  for (const name of [...names].sort()) {
    const earlier = ctx.earlier.components?.securitySchemes?.[name];
    if (doc.components.securitySchemes?.[name] !== undefined || earlier === undefined) continue;
    (doc.components.securitySchemes ??= {})[name] = clone(earlier);
  }
}

function pascalCase(text) {
  return text
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join("");
}

function liftSchema(doc, op, media, entry) {
  if (entry.schema === undefined || refTarget(entry.schema.$ref) !== null) return;
  const name = `${pascalCase(op.operationId)}${MEDIA_SUFFIX[media] ?? pascalCase(media)}Body`;
  if (doc.components.schemas?.[name] !== undefined) throw new SpecMergeError(`components/schemas/${name} exists`);
  (doc.components.schemas ??= {})[name] = entry.schema;
  entry.schema = { $ref: `#/components/schemas/${name}` };
}

function liftRequestSchemas(doc) {
  for (const op of operationMap(doc).values()) {
    for (const [media, entry] of Object.entries(op.requestBody?.content ?? {})) liftSchema(doc, op, media, entry);
  }
}

function checkIds(doc) {
  const seen = new Map();
  for (const [key, op] of operationMap(doc)) {
    if (seen.has(op.operationId))
      throw new SpecMergeError(`${key} and ${seen.get(op.operationId)} share the id ${op.operationId}`);
    seen.set(op.operationId, key);
  }
}

/** A schema no operation references that the code needs (PriceQuote) and no published file has: kept from the earlier one. */
function keepUnreferencedSchemas(doc, ctx, names) {
  for (const name of names) {
    if (doc.components.schemas?.[name] !== undefined || ctx.earlier.components?.schemas?.[name] === undefined) continue;
    retainNode(ctx, { $ref: `#/components/schemas/${name}` });
  }
}

/** The new snapshot. `sources`: [{name, spec}] in SPEC_SOURCES order; `keptSchemas`: schema names kept although no
 * operation references them (SCHEMAS_KEPT); `drop`: `METHOD /path` keys of earlier operations not to keep. */
export function mergeSpecs({ earlier, sources, date, keptSchemas = [], drop = new Set() }) {
  const doc = unite(sources);
  const earlierOps = operationMap(earlier);
  for (const [key, op] of operationMap(doc)) op.operationId = earlierOps.get(key)?.operationId ?? op.operationId;
  const ctx = { earlier, date, nodes: [], operations: [], convert: String(earlier.openapi ?? "").startsWith("3.0") };
  keepComponentFields(doc, ctx);
  keepRequestSurface(doc, ctx, earlierOps);
  keepOperations(doc, ctx, earlierOps, drop);
  keepUnreferencedSchemas(doc, ctx, keptSchemas);
  copyKeptComponents(doc, ctx);
  copyKeptSecuritySchemes(doc, ctx);
  liftRequestSchemas(doc);
  checkIds(doc);
  return doc;
}

/** `METHOD /path` of every operation of `spec` no published file lists, with the date it was first kept. */
export function unlistedOperations(spec) {
  return new Map(
    [...operationMap(spec)]
      .filter(([, op]) => op[UNLISTED_MARK] !== undefined)
      .map(([key, op]) => [key, op[UNLISTED_MARK]]),
  );
}

/** `METHOD /path` of every operation of `earlier` the published files do not list: the operations a merge keeps. */
export function keptKeys(earlier, sources) {
  const published = new Set(sources.flatMap((s) => [...operationMap(s.spec).keys()]));
  return [...operationMap(earlier).keys()].filter((key) => !published.has(key));
}

/**
 * Operation[]: every operation of the committed snapshot with its class, family, model, body media, async kind,
 * `dry_run` flag and generated zod schemas. Built once from the generated facts (`src/generated/operations.gen.ts`)
 * and the generated schemas (`src/generated/zod.gen.ts`) — never written by hand. An exposable /v2 operation whose
 * path no family rule recognises fails loudly when this module loads.
 */
import type { ZodType } from "zod/v4";
import { SPEC_DOCUMENT_SECURITY, SPEC_OPERATIONS } from "../generated/operations.gen.js";
import * as generated from "../generated/zod.gen.js";
import { classify, EXPOSABLE_CLASSES, listingOf, operationKey } from "./classify.js";
import type { HttpMethod, Listing, OperationClass } from "./classify.js";
import type { BodyMedia, SpecOperationFacts } from "./facts.js";

/** The families, in the order the documentation and the discovery tool list them. */
export const FAMILIES = [
  "generate",
  "precise_edit",
  "inpaint",
  "remix",
  "reframe",
  "upscale",
  "replace_background",
  "remove_background",
  "remove_object",
  "describe",
  "segment",
  "layerize",
  "layerize_text",
  "design_html",
  "video_text",
  "video_image",
  "video_reference",
  "video_generate",
  "video_edit",
  "video_upscale",
  "svg",
  "three_d",
  "tool",
  "workflow",
  "generation",
  "account",
  "training",
] as const;

export type Family = (typeof FAMILIES)[number];

/** optional: the body takes `async`; only: the 200 is an acknowledgement (a generation id, no payload); none. */
export type AsyncKind = "optional" | "only" | "none";

/** The documentation index; the snapshot carries no per-operation documentation URL. */
export const DOCS_INDEX_URL = "https://developer.ideogram.ai/v2/llms.txt";

export interface OperationSchemas {
  /** The body schema for the media this server prefers (multipart when taken, else JSON). */
  readonly body: ZodType | null;
  readonly bodyByMedia: { readonly multipart: ZodType | null; readonly json: ZodType | null };
  readonly query: ZodType | null;
  readonly path: ZodType | null;
  readonly response: ZodType | null;
}

export interface Operation {
  readonly id: string;
  readonly key: string;
  readonly method: HttpMethod;
  readonly path: string;
  readonly class: OperationClass;
  /** Whether a published file lists the operation, or the snapshot keeps it from an earlier one (classify.ts). */
  readonly listing: Listing;
  /** null for an operation outside the exposable classes. */
  readonly family: Family | null;
  /** The model a /v2 model path names (its last segment); null for tools, workflows, v1 and account operations. */
  readonly model: string | null;
  /** The body this server sends: multipart when the operation takes it (files), else JSON, else none. */
  readonly body: BodyMedia | "none";
  readonly async: AsyncKind;
  readonly dryRun: boolean;
  /** Always null: the snapshot carries no per-operation URL; see DOCS_INDEX_URL. */
  readonly docsUrl: string | null;
  readonly summary: string;
  readonly facts: SpecOperationFacts;
  readonly schemas: OperationSchemas;
}

interface FamilyMatch {
  readonly family: Family;
  readonly model: string | null;
}

const IMAGE_FAMILIES: Readonly<Record<string, Family>> = {
  generate: "generate",
  "precise-edit": "precise_edit",
  inpaint: "inpaint",
  remix: "remix",
  reframe: "reframe",
  upscale: "upscale",
  "replace-background": "replace_background",
  "remove-background": "remove_background",
  "remove-object": "remove_object",
  describe: "describe",
  segment: "segment",
};

const VIDEO_SUFFIXES: readonly (readonly [string, Family])[] = [
  ["-text-to-video", "video_text"],
  ["-image-to-video", "video_image"],
  ["-reference-to-video", "video_reference"],
];

function imageFamily(segment: string, model: string): FamilyMatch | null {
  const family = IMAGE_FAMILIES[segment];
  return family === undefined ? null : { family, model };
}

/** A video model whose path names no input kind takes every kind in one body (one operation per model): video_generate. */
function videoFamily(model: string): FamilyMatch {
  const hit = VIDEO_SUFFIXES.find(([suffix]) => model.endsWith(suffix));
  return { family: hit?.[1] ?? "video_generate", model };
}

/** The /v2 path rules, first match wins. */
const V2_RULES: readonly (readonly [RegExp, (m: RegExpExecArray) => FamilyMatch | null])[] = [
  [/^\/v2\/image\/([a-z-]+)\/([a-z0-9-]+)$/, (m) => imageFamily(m[1], m[2])],
  [/^\/v2\/design\/layerize\/([a-z0-9-]+)$/, (m) => ({ family: "layerize", model: m[1] })],
  [/^\/v2\/design\/layerize-text\/([a-z0-9-]+)$/, (m) => ({ family: "layerize_text", model: m[1] })],
  [/^\/v2\/design\/html\//, () => ({ family: "design_html", model: null })],
  [/^\/v2\/video\/generate\/([a-z0-9-]+)$/, (m) => videoFamily(m[1])],
  [/^\/v2\/video\/edit\/([a-z0-9-]+)$/, (m) => ({ family: "video_edit", model: m[1] })],
  [/^\/v2\/video\/upscale\/([a-z0-9-]+)$/, (m) => ({ family: "video_upscale", model: m[1] })],
  [/^\/v2\/svg\/(generate|vectorize)\/([a-z0-9-]+)$/, (m) => ({ family: "svg", model: m[2] })],
  [/^\/v2\/3d\/generate\/([a-z0-9-]+)$/, (m) => ({ family: "three_d", model: m[1] })],
  [/^\/v2\/tool\//, () => ({ family: "tool", model: null })],
  [/^\/v2\/workflow\//, () => ({ family: "workflow", model: null })],
  [/^\/v2\/generations\//, () => ({ family: "generation", model: null })],
  [/^\/v2\/(account|assets)\//, () => ({ family: "account", model: null })],
];

/** The v1_only capabilities by path, first match wins: what each one is the v1 form of. */
const V1_RULES: readonly (readonly [RegExp, Family])[] = [
  [/^\/(datasets|models)(\/|$)|\/train-model/, "training"],
  [/^\/v1\/\.well-known\//, "account"],
  [/^\/v1\/edit(-lite)?$/, "precise_edit"],
  [/\/layerize-logos$/, "layerize"],
  [/\/try-on$/, "workflow"],
  [/\/image-to-image$/, "remix"],
  [/\/(magic-prompt|snap-mask|provenance\/verify)$/, "tool"],
  [/\/(generate|generate-design|graphic)(\/stable)?$/, "generate"],
];

function v2Family(path: string): FamilyMatch | null {
  for (const [pattern, match] of V2_RULES) {
    const m = pattern.exec(path);
    if (m !== null) return match(m);
  }
  return null;
}

function v1Family(path: string): FamilyMatch | null {
  const hit = V1_RULES.find(([pattern]) => pattern.test(path));
  return hit === undefined ? null : { family: hit[1], model: null };
}

function familyOf(facts: SpecOperationFacts, cls: OperationClass): FamilyMatch | null {
  if (!EXPOSABLE_CLASSES.has(cls)) return null;
  const match = cls === "v1_only" ? v1Family(facts.path) : v2Family(facts.path);
  if (match === null) throw new Error(`no family rule recognises ${operationKey(facts)} (${cls})`);
  return match;
}

/** `optional`: the body takes `async`; `only`: the 200 is an acknowledgement — a generation id with at most the job's
 * own facts (time, status, seed, the size a reframe will make), no payload; an answer that NAMES a generation beside
 * facts of its own (provenance verify) is no job; `none`: anything else. test/overlay.test.mjs pins the kinds. */
function asyncKindOf(facts: SpecOperationFacts): AsyncKind {
  if (facts.asyncField) return "optional";
  const props = facts.responseProperties;
  const acknowledgement = props.includes("generation_id") && props.every((p) => ACKNOWLEDGEMENT_PROPERTIES.has(p));
  return acknowledgement ? "only" : "none";
}

const ACKNOWLEDGEMENT_PROPERTIES: ReadonlySet<string> = new Set([
  "generation_id",
  "created",
  "status",
  "seed",
  "width",
  "height",
  "generation_kind", // the kind of job to poll (sampling, workflow): the SVG generations answer it at acceptance
]);

/** The generated schemas by lower-cased export name (the generator's names are a case transform of operationId). */
const GENERATED_BY_NAME: ReadonlyMap<string, ZodType> = new Map(
  Object.entries(generated).map(([name, schema]) => [name.toLowerCase(), schema as ZodType]),
);

/** The generated schema of one part of an operation, by the generator's naming rule (`z<OperationId><Part>`). */
export function generatedSchema(operationId: string, part: "body" | "query" | "path" | "response"): ZodType | null {
  return GENERATED_BY_NAME.get(`z${operationId.replaceAll("_", "")}${part}`.toLowerCase()) ?? null;
}

export function generatedComponent(name: string): ZodType | null {
  return GENERATED_BY_NAME.get(`z${name}`.toLowerCase()) ?? null;
}

function componentOrNull(name: string | null): ZodType | null {
  return name === null ? null : generatedComponent(name);
}

/** The generator emits one body per operation; the body of each media type is read from its component instead. */
function schemasOf(facts: SpecOperationFacts): OperationSchemas {
  const id = facts.id;
  const multipart = componentOrNull(facts.requestSchemas.multipart);
  const json = componentOrNull(facts.requestSchemas.json);
  return {
    body: multipart ?? json ?? generatedSchema(id, "body"),
    bodyByMedia: { multipart, json },
    query: generatedSchema(id, "query"),
    path: generatedSchema(id, "path"),
    response: generatedSchema(id, "response"),
  };
}

const NO_SCHEMAS: OperationSchemas = {
  body: null,
  bodyByMedia: { multipart: null, json: null },
  query: null,
  path: null,
  response: null,
};

/** The body schema of the media a request is sent with. */
export function bodySchemaFor(op: Operation, media: BodyMedia): ZodType | null {
  return op.schemas.bodyByMedia[media] ?? op.schemas.body;
}

function buildOperation(facts: SpecOperationFacts): Operation {
  const cls = classify(facts, SPEC_DOCUMENT_SECURITY);
  const match = familyOf(facts, cls);
  const exposable = EXPOSABLE_CLASSES.has(cls);
  return Object.freeze({
    id: facts.id,
    key: operationKey(facts),
    method: facts.method,
    path: facts.path,
    class: cls,
    listing: listingOf(facts.unlistedSince),
    family: match?.family ?? null,
    model: match?.model ?? null,
    body: facts.bodies[0] ?? "none",
    async: asyncKindOf(facts),
    dryRun: facts.dryRun,
    docsUrl: null,
    summary: facts.summary,
    facts,
    schemas: exposable ? schemasOf(facts) : NO_SCHEMAS,
  });
}

/** Every operation of the snapshot, in the specification's order. */
export const OPERATIONS: readonly Operation[] = Object.freeze(SPEC_OPERATIONS.map(buildOperation));

const BY_ID: ReadonlyMap<string, Operation> = new Map(OPERATIONS.map((op) => [op.id, op]));

export function operationById(id: string): Operation | null {
  return BY_ID.get(id) ?? null;
}

/** The operation's 200 is a file (an image, a video, an HTML document), not JSON: the answer is saved, never parsed. */
export function answersWithFile(op: Operation): boolean {
  return ["image", "video", "html"].includes(op.facts.responseMedia);
}

export function isExposable(op: Operation): boolean {
  return EXPOSABLE_CLASSES.has(op.class);
}

/** The /v2 model operation of a family and model, or null. */
export function modelOperation(family: Family, model: string): Operation | null {
  return OPERATIONS.find((op) => op.family === family && op.model === model && op.path.startsWith("/v2/")) ?? null;
}

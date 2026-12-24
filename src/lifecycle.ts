/**
 * A generation from request to outcome. A call is sent asynchronously when the operation takes `async`, so the API
 * answers with the generation id the moment it accepts the job; the tool then waits a bounded time (default 45 s, at
 * most 50 s: the MCP client times a call out at 60 s), polling GET /v2/generations/{id} at 2 s, ×1.5, capped at 30 s
 * (a cap the 50 s wait never reaches: the gaps run 2, 3, 4.5, 6.75, 10.1, 15.2 s — one cap for images and video). The outcome is Completed, Failed, Pending (the id, to resume with `ideogram_generation`) or
 * ContractMismatch — a 2xx body the generated schema rejects is never passed off as a success.
 */
import { z } from "zod/v4";
import type { ZodError } from "zod/v4";
import type { IdeogramClient, ApiRequest } from "./client.js";
import { COUNTERS } from "./counters.js";
import { IdeogramApiError } from "./errors.js";
import { zGetGenerationV2Response } from "./generated/zod.gen.js";
import { responseSchemaFor } from "./spec/overlay.js";
import { operationById } from "./spec/operations.js";
import type { Operation } from "./spec/operations.js";

import { boundedBy, sleepWithin } from "./budget.js";
import type { CallBudget, Clock } from "./budget.js";
import { issueLines } from "./issues.js";

export { SYSTEM_CLOCK } from "./budget.js";
export type { Clock } from "./budget.js";

export const WAIT_DEFAULT_S = 45;
export const WAIT_MAX_S = 50;
export const POLL_FIRST_MS = 2_000;
export const POLL_FACTOR = 1.5;
export const POLL_CAP_MS = 30_000;

export interface ImageItem {
  readonly url: string | null;
  /** The result as an Ideogram asset (`ImageGenerationObject.asset_id`), for the `*_asset_identifier(s)` inputs of a later call. */
  readonly assetId: string | null;
  readonly resolution: string | null;
  readonly seed: number | null;
  readonly prompt: string | null;
  readonly isImageSafe: boolean;
}

/** One layerized design: the text-free base image and the detected text as positioned blocks (the specification's
 * `LayerizedImageObject` / `TextLayerizerResultObject`; the blocks are passed through as the API lists them). */
export interface LayeredItem {
  readonly baseImageUrl: string | null;
  /** The layered design itself, when the API links one. */
  readonly url: string | null;
  /** The editable page of a `layerized_design.generation`. */
  readonly htmlUrl: string | null;
  readonly resolution: string | null;
  readonly seed: number | null;
  readonly isImageSafe: boolean;
  /** The detected blocks as the API lists them: the text blocks of a layerized design, the matched layers of layerize logos. */
  readonly textBlocks: readonly unknown[];
  readonly blocksKind: "text blocks" | "layers";
  /** The editable document of a design layerizer (`document`: its canvas and layers), as the API lists it. */
  readonly document: unknown;
  /** The id `GET /v2/design/html/{layerize_id}` downloads the design's HTML by. */
  readonly layerizeId: string | null;
  /** The layered SVG the model drew, on a model that draws one. */
  readonly svgUrl: string | null;
  /** The design lists something a caller can use besides its base image (LISTED_FIELDS). */
  readonly listed: boolean;
}

/** One generated video (the specification's `VideoObject`): the link expires like an image's; saved as mp4. */
export interface VideoItem {
  readonly url: string | null;
  readonly prompt: string | null;
  readonly resolution: string | null;
  readonly aspectRatio: string | null;
  readonly durationS: number | null;
}

export type Payload =
  | { readonly kind: "images"; readonly items: readonly ImageItem[] }
  | { readonly kind: "videos"; readonly items: readonly VideoItem[] }
  | { readonly kind: "layered"; readonly items: readonly LayeredItem[] }
  | {
      readonly kind: "description";
      readonly descriptionId: string;
      readonly texts: readonly string[];
      readonly jsonPrompt: unknown;
      readonly aspectRatio: string | null;
    }
  | { readonly kind: "record"; readonly body: unknown };

export interface ContractMismatch {
  readonly kind: "contract_mismatch";
  readonly status: number;
  readonly generationId: string | null;
  /** At most ten issues, each its path and message (never the offending value). */
  readonly issues: readonly string[];
  readonly bodyExcerpt: string;
}

export type Outcome =
  | {
      readonly kind: "completed";
      readonly generationId: string | null;
      readonly payload: Payload;
      readonly usageCostUsdMicros: bigint | null;
    }
  | { readonly kind: "pending"; readonly generationId: string; readonly note: string | null }
  | { readonly kind: "failed"; readonly generationId: string; readonly failureReason: string }
  | ContractMismatch;

export interface WaitOptions {
  /** Seconds to wait for the result; 0 returns the generation id at acceptance. Clamped to WAIT_MAX_S. */
  readonly waitS: number;
  readonly clock: Clock;
  /** The tool call's budget: no request, poll or download of this generation outlives it. */
  readonly budget: CallBudget;
}

const ImageItemShape = z.looseObject({
  object_type: z.string().optional(),
  url: z.string().nullish(),
  resolution: z.string().optional(),
  seed: z.number().optional(),
  prompt: z.string().optional(),
  is_image_safe: z.boolean().optional(),
  asset_id: z.string().nullish(),
});

const VideoItemShape = z.looseObject({
  object_type: z.literal("video.generation"),
  url: z.string().nullish(),
  prompt: z.string().optional(),
  resolution: z.string().optional(),
  aspect_ratio: z.string().optional(),
  duration: z.number().optional(),
});

/** A layered design names its kind, or — the design layerizers' immediate answer names none — carries a document or
 * a layerize id no image has. */
const LayeredItemShape = z.looseObject({
  object_type: z.enum(["layerized_image", "layerized_design.generation"]).optional(),
  document: z.unknown().optional(),
  layerize_id: z.string().nullish(),
  svg_url: z.string().nullish(),
  base_image_url: z.string().nullish(),
  url: z.string().nullish(),
  html_url: z.string().nullish(),
  resolution: z.string().optional(),
  seed: z.number().optional(),
  is_image_safe: z.boolean().optional(),
  text_blocks: z.array(z.unknown()).optional(),
});

const BodyShape = z.looseObject({
  generation_id: z.string().optional(),
  data: z.array(z.unknown()).optional(),
  description_id: z.string().optional(),
  descriptions: z.array(z.looseObject({ text: z.string() })).optional(),
  json_prompt: z.unknown().optional(),
  base_image_url: z.unknown().optional(), // read as unknown: the probe must never reject a body for a field another kind spells differently
  layers: z.unknown().optional(),
  aspect_ratio: z.unknown().optional(),
});

/** The generation id a body carries, read without trusting the rest of it. */
function generationIdOf(body: unknown): string | null {
  const parsed = BodyShape.safeParse(body);
  return parsed.success ? (parsed.data.generation_id ?? null) : null;
}

export function contractMismatch(status: number, body: unknown, error: ZodError): ContractMismatch {
  COUNTERS.contractMismatches += 1;
  const issues = issueLines(error, "(root)").slice(0, 10);
  const text = JSON.stringify(body) ?? String(body);
  return {
    kind: "contract_mismatch",
    status,
    generationId: generationIdOf(body),
    issues,
    bodyExcerpt: text.slice(0, 300),
  };
}

/** An image entry names an `image…` object type, the SVG one (`svg.generation`: saved as .svg), or none. */
const IMAGE_OBJECT = (type: string | undefined): boolean =>
  type === undefined || type.startsWith("image") || type === "svg.generation";

function imageItems(data: readonly unknown[]): ImageItem[] | null {
  const items: ImageItem[] = [];
  for (const raw of data) {
    const item = ImageItemShape.safeParse(raw);
    if (!item.success || !IMAGE_OBJECT(item.data.object_type)) return null;
    const d = item.data;
    items.push({
      url: d.url ?? null,
      assetId: d.asset_id ?? null,
      resolution: d.resolution ?? null,
      seed: d.seed ?? null,
      prompt: d.prompt ?? null,
      isImageSafe: d.is_image_safe ?? d.url != null,
    });
  }
  return items;
}

function videoItems(data: readonly unknown[]): VideoItem[] | null {
  const items: VideoItem[] = [];
  for (const raw of data) {
    const item = VideoItemShape.safeParse(raw);
    if (!item.success) return null;
    const d = item.data;
    items.push({
      url: d.url ?? null,
      prompt: d.prompt ?? null,
      resolution: d.resolution ?? null,
      aspectRatio: d.aspect_ratio ?? null,
      durationS: d.duration ?? null,
    });
  }
  return items;
}

/** The fields only a layered design carries: an entry with one of them is a design, whether it names its object type
 * or not (a design layerizer's immediate answer names none). */
const LAYERED_FIELDS: readonly string[] = [
  "base_image_url",
  "document",
  "layerize_id",
  "svg_url",
  "html_url",
  "text_blocks",
];

/** What a caller can use of a design besides its base image: its link, its page, its text blocks, its document, the id
 * its HTML is downloaded by, its layered SVG. */
const LISTED_FIELDS: readonly string[] = ["url", "html_url", "text_blocks", "document", "layerize_id", "svg_url"];

function listedIn(item: object, fields: readonly string[]): boolean {
  return fields.some((field) => {
    const value = (item as Record<string, unknown>)[field];
    return value !== undefined && value !== null && (!Array.isArray(value) || value.length > 0);
  });
}

function isLayered(d: z.infer<typeof LayeredItemShape>): boolean {
  return d.object_type !== undefined || listedIn(d, LAYERED_FIELDS);
}

function layeredItems(data: readonly unknown[]): LayeredItem[] | null {
  const items: LayeredItem[] = [];
  for (const raw of data) {
    const item = LayeredItemShape.safeParse(raw);
    if (!item.success || !isLayered(item.data)) return null;
    const d = item.data;
    const listed = listedIn(d, LISTED_FIELDS);
    items.push({
      baseImageUrl: d.base_image_url ?? null,
      url: d.url ?? null,
      htmlUrl: d.html_url ?? null,
      resolution: d.resolution ?? null,
      seed: d.seed ?? null,
      isImageSafe: d.is_image_safe ?? (listed || d.base_image_url != null), // the flag is required by the schema; absent, anything listed counts as safe
      listed,
      textBlocks: d.text_blocks ?? [],
      blocksKind: "text blocks",
      document: d.document ?? null,
      layerizeId: d.layerize_id ?? null,
      svgUrl: d.svg_url ?? null,
    });
  }
  return items;
}

/** Layerize logos (v1): one design — the text-free base image and the detected layers, each naming the reference it matched. */
function logosPayload(layers: readonly unknown[], baseImageUrl: unknown): Payload {
  return {
    kind: "layered",
    items: [
      {
        baseImageUrl: typeof baseImageUrl === "string" ? baseImageUrl : null,
        url: null,
        htmlUrl: null,
        resolution: null,
        seed: null,
        isImageSafe: true,
        textBlocks: layers,
        blocksKind: "layers",
        document: null,
        layerizeId: null,
        svgUrl: null,
        listed: layers.length > 0,
      },
    ],
  };
}

/** The payload of a body that carries one (data, descriptions, a JSON prompt); null for an acknowledgement. */
export function payloadOf(body: unknown): Payload | null {
  const parsed = BodyShape.safeParse(body);
  if (!parsed.success) return { kind: "record", body };
  const b = parsed.data;
  if (b.descriptions !== undefined || b.json_prompt !== undefined) {
    const texts = (b.descriptions ?? []).map((d) => d.text);
    return {
      kind: "description",
      descriptionId: b.description_id ?? "",
      texts,
      jsonPrompt: b.json_prompt ?? null,
      aspectRatio: typeof b.aspect_ratio === "string" ? b.aspect_ratio : null,
    }; // a magic prompt names the ratio the model picked
  }
  if (Array.isArray(b.layers)) return logosPayload(b.layers, b.base_image_url);
  if (b.data === undefined) return b.generation_id === undefined ? { kind: "record", body } : null;
  const layered = layeredItems(b.data); // first: a design layerizer's item names no object type an image would not
  if (layered !== null) return { kind: "layered", items: layered };
  const items = imageItems(b.data);
  if (items !== null) return { kind: "images", items };
  const videos = videoItems(b.data);
  return videos === null ? { kind: "record", body } : { kind: "videos", items: videos };
}

/** The request with `async: true` when the operation takes it, so the API answers at acceptance; a caller who set `async`
 * explicitly (ideogram_api) keeps their value. */
export function asAsync(req: ApiRequest): ApiRequest {
  if (req.op.async !== "optional" || req.body === null || req.body.fields.async !== undefined) return req;
  return { ...req, body: { ...req.body, fields: { ...req.body.fields, async: true } } };
}

function clampWait(waitS: number): number {
  return Math.max(0, Math.min(WAIT_MAX_S, waitS));
}

/** The video families (video_text, video_image, video_reference): their results are videos, saved and never inline. */
export function isVideoFamily(family: string | null): boolean {
  return family !== null && family.startsWith("video");
}

/** Runs one generation: send (async when possible), then the bounded wait. */
export async function execute(client: IdeogramClient, req: ApiRequest, options: WaitOptions): Promise<Outcome> {
  const started = options.clock.now();
  const result = await client.call(asAsync(req), options.budget);
  const body = withImageKind(result.body);
  if (req.op.id === GENERATION_OP?.id) {
    // a lookup, not a job: its status is read as one, and a still-pending generation is polled for the rest of the wait
    const id = String(req.path.generation_id ?? "");
    const first = generationOutcome(id, result.status, body);
    if (first.kind !== "pending") return first;
    return poll(client, id, started + clampWait(options.waitS) * 1000, POLL_CAP_MS, options.budget, first.note);
  }
  const schema = responseSchemaFor(req.op);
  const checked = schema === null ? { success: true as const } : schema.safeParse(body);
  if (!checked.success) return contractMismatch(result.status, body, checked.error);
  const payload = payloadOf(body);
  const generationId = generationIdOf(body);
  if (payload !== null) return { kind: "completed", generationId, payload, usageCostUsdMicros: null };
  // an operation that is no job (provenance verify) answers a record that may NAME a generation (the one that made the
  // image): nothing to poll — the body is the answer
  if (req.op.async === "none")
    return { kind: "completed", generationId: null, payload: { kind: "record", body }, usageCostUsdMicros: null };
  if (generationId === null) throw new Error(`${req.op.id} answered without a payload or a generation id`);
  const deadline = started + clampWait(options.waitS) * 1000;
  return poll(client, generationId, deadline, POLL_CAP_MS, options.budget);
}

/** Resumes a generation by id: the same bounded wait, from now. */
export async function resume(client: IdeogramClient, generationId: string, options: WaitOptions): Promise<Outcome> {
  const deadline = options.clock.now() + clampWait(options.waitS) * 1000;
  // the status is read once whatever the wait (wait_s 0 is "tell me now"): only the polls are bounded by it
  const first = await fetchGeneration(client, generationId, options.budget);
  if (first.kind !== "pending") return first;
  return poll(client, generationId, deadline, POLL_CAP_MS, options.budget, first.note);
}

const GENERATION_OP = operationById("get_generation_v2");

/** A poll failure that says nothing about the generation (the network, a 5xx, a 429, a 2xx whose body did not arrive
 * whole or was not JSON): the id stays pending. A 4xx is an answer about the id (404 unknown, 401/403 not this account)
 * and is reported as the error it is. */
function transientPollFailure(error: IdeogramApiError): boolean {
  if (error.code === "RESPONSE_READ_FAILED" || error.code === "INVALID_JSON") return true;
  return error.status === 0 || error.status === 429 || error.status >= 500;
}

/** One poll; a transient failure keeps the id (pending, with the error as its note) and is counted. A poll the WAIT cuts
 * in flight is the wait ending, not a poll failure: the id is pending with nothing to note (the caller collects it with
 * ideogram_generation) — Grok r5. */
export async function fetchGeneration(
  client: IdeogramClient,
  generationId: string,
  budget: CallBudget,
): Promise<Outcome> {
  if (GENERATION_OP === null) throw new Error("the snapshot lacks get_generation_v2");
  let result;
  try {
    result = await client.call(
      { op: GENERATION_OP, path: { generation_id: generationId }, query: {}, headers: {}, body: null, dryRun: false },
      budget,
    );
  } catch (error) {
    if (error instanceof IdeogramApiError && error.code === "WAIT_TIMEOUT")
      return { kind: "pending", generationId, note: null };
    if (!(error instanceof IdeogramApiError) || !transientPollFailure(error)) throw error;
    COUNTERS.pollErrors += 1;
    return { kind: "pending", generationId, note: `the last poll failed: ${error.toMcpError()}` };
  }
  return generationOutcome(generationId, result.status, result.body);
}

/** The specification states in prose what its discriminator does not: "entries without an object_type are images" —
 * except an entry carrying `duration`, a VideoObject's required integer that no image object has (the specification
 * leaves VideoObject.object_type optional): that one is a video; and an entry carrying a field only a layered design
 * has (LAYERED_FIELDS: a design layerizer's immediate answer names no type), which stays as it is. */
export function withImageKind(body: unknown): unknown {
  const parsed = BodyShape.safeParse(body);
  if (!parsed.success || parsed.data.data === undefined) return body;
  const data = parsed.data.data.map((item) =>
    item !== null && typeof item === "object" && !("object_type" in item) && !listedIn(item, LAYERED_FIELDS) // a design stays untyped
      ? { ...item, object_type: "duration" in item ? "video.generation" : "image.generation" }
      : item,
  );
  return { ...(body as Record<string, unknown>), data };
}

function generationOutcome(generationId: string, status: number, body: unknown): Outcome {
  const parsed = zGetGenerationV2Response.safeParse(withImageKind(body));
  if (!parsed.success) return contractMismatch(status, body, parsed.error);
  const g = parsed.data;
  if (g.status === "failed")
    return { kind: "failed", generationId, failureReason: g.failure_reason ?? "(no reason given)" };
  if (g.status === "pending") return { kind: "pending", generationId, note: null };
  const payload = payloadOf({ data: g.data ?? [] }) ?? { kind: "record", body };
  return { kind: "completed", generationId, payload, usageCostUsdMicros: g.usage_cost_usd_micros ?? null };
}

/** Polls until the wait's deadline or the call's, whichever is first: a poll never outlives either. A wait that ends
 * reports the last transient failure (`note`) the caller saw, never silence in its place. */
async function poll(
  client: IdeogramClient,
  generationId: string,
  waitDeadline: number,
  capMs: number,
  budget: CallBudget,
  note: string | null = null,
): Promise<Outcome> {
  const bounded = boundedBy(budget, waitDeadline);
  const clock = bounded.clock;
  let delay = POLL_FIRST_MS;
  try {
    for (;;) {
      if (clock.now() + delay > bounded.deadline) return { kind: "pending", generationId, note };
      await sleepWithin(bounded, delay); // a cancelled call does not finish its sleep
      const outcome = await fetchGeneration(client, generationId, bounded);
      if (outcome.kind !== "pending" || outcome.note !== null) return outcome;
      delay = Math.min(delay * POLL_FACTOR, capMs);
    }
  } finally {
    bounded.end(); // the wait's timer does not outlive the poll
  }
}

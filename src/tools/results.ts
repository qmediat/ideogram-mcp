/**
 * An Outcome as the text a tool returns. Images are downloaded into the output directory (an unsafe image — no URL —
 * is counted, never fetched; a failed download is counted and listed); the generation id is always shown so a client
 * never resubmits paid work; a cost is shown when the API reports one; every 1.x mapping the adapter made is said.
 * With `inline_images` each saved image under INLINE_MAX_BYTES is also returned as image content (base64), for a
 * client that cannot read this machine's files; a larger one is listed by path only, and said.
 */
import { readFile } from "node:fs/promises";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { MediaKind, SavedFile } from "../client.js";
import { COUNTERS } from "../counters.js";
import { INLINE_MAX_BYTES, INLINE_MAX_TOTAL_BYTES, mbText } from "../spec/overlay.js";
import { IdeogramApiError } from "../errors.js";
import { microsToUsd } from "../cost.js";
import type { ImageItem, LayeredItem, Outcome, Payload, VideoItem } from "../lifecycle.js";
import type { ToolContext } from "./context.js";
import { VIDEO_INLINE_NOTE } from "./fields.js";

/** JSON text of a value that may hold bigints (the generated schemas parse int64 as bigint). */
export function jsonText(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2) ?? "null";
}

function imageLine(path: string, item: ImageItem): string {
  const lines = [`Saved: ${path}`, `  Resolution: ${item.resolution ?? "unknown"}`];
  if (item.seed !== null) lines.push(`  Seed: ${item.seed}`);
  if (item.assetId !== null)
    lines.push(
      `  Asset: ${JSON.stringify({ asset_type: "RESPONSE", asset_id: item.assetId })} (an *_asset_identifier input of a later call)`,
    );
  if (item.prompt !== null) lines.push(`  Prompt used: ${item.prompt}`);
  return lines.join("\n");
}

interface Saved {
  readonly lines: string[];
  readonly saved: number;
  readonly files: SavedFile[];
}

type Download = { readonly ok: true; readonly file: SavedFile } | { readonly ok: false; readonly line: string };

/** Every result file downloaded at once, each outcome typed: the one loop of images, base images and videos. A failure
 * is counted and said beside its URL; one the call's budget cut names the re-collect path (the id is above). */
async function downloadAll(ctx: ToolContext, urls: readonly string[], kind: MediaKind): Promise<Download[]> {
  const results = await Promise.allSettled(
    urls.map((url) => ctx.client.download(url, ctx.outputDir, ctx.budget, kind)),
  );
  return results.map((result, i) => {
    if (result.status === "fulfilled") return { ok: true, file: result.value };
    COUNTERS.downloadFailures += 1;
    const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
    const later =
      result.reason instanceof IdeogramApiError && result.reason.code === "CALL_TIMEOUT"
        ? " (ideogram_generation with the id above saves the generation's files in a new call)"
        : "";
    return { ok: false, line: `Not saved: ${urls[i]} — ${reason}${later}` };
  });
}

/** Downloads the images Ideogram's safety check passed and that have a URL (the specification says a withheld image
 * has none; one that carries both is still withheld, never fetched). */
async function saveImages(ctx: ToolContext, items: readonly ImageItem[]): Promise<Saved> {
  const safe = items.filter((item) => item.url !== null && item.isImageSafe);
  const downloads = await downloadAll(
    ctx,
    safe.map((item) => item.url as string),
    "image",
  );
  const files = downloads.flatMap((d) => (d.ok ? [d.file] : []));
  const lines = downloads.map((d, i) => (d.ok ? imageLine(d.file.path, safe[i]) : d.line));
  const unsafe = items.length - safe.length;
  if (unsafe > 0) lines.push(`${unsafe} image(s) withheld by Ideogram's safety check (nothing downloaded)`);
  return { lines, saved: files.length, files };
}

type ImageContent = { type: "image"; data: string; mimeType: string };

/** The raster image types a client renders as image content; an SVG or a video is saved, never inlined. */
const INLINE_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/** The media type as a client expects it: no parameters, `image/jpg` as `image/jpeg`. */
function inlineMimeType(contentType: string): string {
  const bare = contentType.split(";")[0].trim().toLowerCase();
  return bare === "image/jpg" ? "image/jpeg" : bare;
}

/** The saved images as content items, each under the inline cap and all of them under the total; the rest are named
 * with their size instead, and a file that cannot be read back is named with the reason — the result (the id, the
 * saved paths) is never lost to an inline omission. */
export async function inlineContent(files: readonly SavedFile[]): Promise<{ items: ImageContent[]; lines: string[] }> {
  const items: ImageContent[] = [];
  const lines: string[] = [];
  let total = 0;
  for (const file of files) {
    const mimeType = inlineMimeType(file.contentType);
    if (!INLINE_TYPES.has(mimeType)) {
      lines.push(`Not returned inline: ${file.path} is ${mimeType}, not a raster image`);
      continue;
    }
    if (file.bytes > INLINE_MAX_BYTES) {
      lines.push(
        `Not returned inline: ${file.path} is ${file.bytes} bytes, over ${mbText(INLINE_MAX_BYTES, 2)} (${INLINE_MAX_BYTES} bytes)`,
      );
      continue;
    }
    if (total + file.bytes > INLINE_MAX_TOTAL_BYTES) {
      lines.push(
        `Not returned inline: ${file.path} would take this result past ${mbText(INLINE_MAX_TOTAL_BYTES, 2)} of images`,
      );
      continue;
    }
    try {
      items.push({ type: "image", data: (await readFile(file.path)).toString("base64"), mimeType });
      total += file.bytes;
    } catch (error) {
      COUNTERS.inlineReadFailures += 1;
      lines.push(
        `Not returned inline: ${file.path} could not be read back (${error instanceof Error ? error.message : String(error)})`,
      );
    }
  }
  return { items, lines };
}

export interface ResultOptions {
  readonly inlineImages?: boolean;
}

interface Shaped {
  readonly lines: string[];
  readonly isError: boolean;
  readonly files?: SavedFile[];
}

/** A withheld design is said and nothing of it is shown; a safe one lists what Ideogram gave. */
function designLines(item: LayeredItem, i: number): string[] {
  if (!item.isImageSafe)
    return [`Design ${i + 1} withheld by Ideogram's safety check (nothing shown, nothing downloaded)`];
  return [
    ...(item.baseImageUrl === null ? [`Design ${i + 1}: no base image listed by Ideogram`] : []),
    ...(item.url === null ? [] : [`Design ${i + 1}: ${item.url} (Ideogram's links expire; download it to keep it)`]),
    ...(item.htmlUrl === null ? [] : [`Editable page of design ${i + 1}: ${item.htmlUrl} (expires as well)`]),
    `${item.blocksKind === "layers" ? "Layers" : "Text blocks"} of design ${i + 1} (${item.textBlocks.length}):\n${jsonText(item.textBlocks)}`,
    ...layerizerLines(item, i),
  ];
}

/** What a design layerizer adds: the layered SVG's link, the id its HTML is downloaded by, the editable document. */
function layerizerLines(item: LayeredItem, i: number): string[] {
  return [
    ...(item.svgUrl === null ? [] : [`Layered SVG of design ${i + 1}: ${item.svgUrl} (expires as well)`]),
    ...(item.layerizeId === null
      ? []
      : [
          `Layerize id of design ${i + 1}: ${item.layerizeId} (ideogram_api get its HTML: editWorkflow_get_layerize_html with path layerize_id)`,
        ]),
    ...(item.document === null ? [] : [`Document of design ${i + 1}:\n${jsonText(item.document)}`]),
  ];
}

/** A layerized design: its base image (when listed) is saved as any image is; its link, its editable page and its
 * text blocks follow. A design is usable by its base image, its link, its page or its text blocks; only one Ideogram
 * withheld, or one that lists none of them, is an error. */
async function layeredResult(ctx: ToolContext, items: readonly LayeredItem[]): Promise<Shaped> {
  const withBase = items.filter((item) => item.isImageSafe && item.baseImageUrl !== null);
  const base: ImageItem[] = withBase.map((item) => ({
    url: item.baseImageUrl,
    assetId: null,
    resolution: item.resolution,
    seed: item.seed,
    prompt: null,
    isImageSafe: true,
  }));
  const images = await saveImages(ctx, base);
  const usable =
    items.some(
      (item) =>
        item.isImageSafe &&
        (item.url !== null || item.htmlUrl !== null || item.textBlocks.length > 0 || item.document !== null),
    ) || images.saved > 0;
  const head = `${images.saved} of ${withBase.length} base image(s) saved (${items.length} design(s)).`;
  return { lines: [head, ...images.lines, ...items.flatMap(designLines)], isError: !usable, files: images.files };
}

/** Generated videos: each saved as mp4 under the video cap (a link that answers an image is refused, never counted;
 * never inline — said when inline_images was asked), its measured length, resolution and size said. */
async function videosResult(ctx: ToolContext, items: readonly VideoItem[], inlineAsked: boolean): Promise<Shaped> {
  const withUrl = items.filter((item) => item.url !== null);
  const downloads = await downloadAll(
    ctx,
    withUrl.map((item) => item.url as string),
    "video",
  );
  const lines: string[] = [];
  let saved = 0;
  downloads.forEach((d, i) => {
    if (!d.ok) {
      lines.push(d.line);
      return;
    }
    const item = withUrl[i];
    saved += 1;
    lines.push(
      `Saved: ${d.file.path}`,
      `  Duration: ${item.durationS ?? "?"} s · Resolution: ${item.resolution ?? "?"} · Aspect: ${item.aspectRatio ?? "?"} · Size: ${mbText(d.file.bytes, 1)}`,
    );
    if (item.prompt !== null) lines.push(`  Prompt used: ${item.prompt}`);
  });
  const withheld = items.length - withUrl.length;
  if (withheld > 0) lines.push(`${withheld} video(s) listed without a link (nothing downloaded)`);
  if (inlineAsked) lines.push(VIDEO_INLINE_NOTE);
  return { lines: [`${saved} of ${items.length} video(s) saved.`, ...lines], isError: saved === 0 };
}

function descriptionLines(payload: Extract<Payload, { kind: "description" }>): string[] {
  const lines = payload.texts.map((text, i) => `${i + 1}. ${text}`);
  if (payload.aspectRatio !== null) lines.push(`Aspect ratio: ${payload.aspectRatio}`);
  if (payload.jsonPrompt !== null) lines.push(`JSON prompt:\n${jsonText(payload.jsonPrompt)}`);
  return lines;
}

async function completedResult(
  ctx: ToolContext,
  outcome: Extract<Outcome, { kind: "completed" }>,
  options: ResultOptions,
): Promise<Shaped> {
  const head = outcome.generationId === null ? [] : [`Generation ${outcome.generationId} completed.`];
  if (outcome.usageCostUsdMicros !== null)
    head.push(`Cost reported by Ideogram: ${microsToUsd(outcome.usageCostUsdMicros)} USD`);
  const payload = outcome.payload;
  if (payload.kind === "description") return { lines: [...head, ...descriptionLines(payload)], isError: false };
  if (payload.kind === "record") return { lines: [...head, jsonText(payload.body)], isError: false };
  if (payload.kind === "videos") {
    const videos = await videosResult(ctx, payload.items, options.inlineImages === true);
    return { lines: [...head, ...videos.lines], isError: videos.isError }; // never inline: a video is not image content
  }
  if (payload.kind === "layered") {
    const layered = await layeredResult(ctx, payload.items);
    return { lines: [...head, ...layered.lines], isError: layered.isError, files: layered.files };
  }
  if (payload.items.length === 0)
    return {
      lines: [...head, "Ideogram listed no image or video for this generation (nothing to save)."],
      isError: true,
    };
  const images = await saveImages(ctx, payload.items);
  const summary = `${images.saved} of ${payload.items.length} image(s) saved.`;
  return { lines: [...head, summary, ...images.lines], isError: images.saved === 0, files: images.files };
}

function otherResult(outcome: Exclude<Outcome, { kind: "completed" }>): Shaped {
  switch (outcome.kind) {
    case "pending":
      return {
        lines: [
          `Accepted: generation ${outcome.generationId} is still running.`,
          `Collect it with ideogram_generation {"generation_id": "${outcome.generationId}"} — do not send the request again (it would be billed again).`,
          ...(outcome.note === null ? [] : [outcome.note]),
        ],
        isError: false,
      };
    case "failed":
      return { lines: [`Generation ${outcome.generationId} failed: ${outcome.failureReason}`], isError: true };
    case "contract_mismatch":
      return {
        lines: [
          `Ideogram answered ${outcome.status} with a body that does not match its own specification; not treated as a success.`,
          ...(outcome.generationId === null
            ? []
            : [`Generation id: ${outcome.generationId} (ideogram_generation can look it up)`]),
          ...outcome.issues.map((issue) => `  ${issue}`),
          `Body (start): ${outcome.bodyExcerpt}`,
        ],
        isError: true,
      };
  }
}

export async function outcomeResult(
  ctx: ToolContext,
  outcome: Outcome,
  notes: readonly string[],
  options: ResultOptions = {},
): Promise<CallToolResult> {
  const shaped = outcome.kind === "completed" ? await completedResult(ctx, outcome, options) : otherResult(outcome);
  const inline =
    options.inlineImages === true && shaped.files !== undefined
      ? await inlineContent(shaped.files)
      : { items: [], lines: [] };
  const lines = [...shaped.lines, ...inline.lines];
  if (notes.length > 0) lines.push(`Mapped from the 1.x inputs: ${notes.join("; ")}`);
  return {
    content: [{ type: "text", text: lines.join("\n") }, ...inline.items],
    ...(shaped.isError ? { isError: true } : {}),
  };
}

export function textResult(text: string, isError = false): CallToolResult {
  return { content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) };
}

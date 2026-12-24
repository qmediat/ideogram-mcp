/**
 * The HTTP client of the v2 API: one call per operation with the four request locations (src/wire.ts), the `Api-Key`
 * header only, `dry_run` as a query parameter, typed 402/429 errors from `GenerationErrorResponse`, and streamed
 * downloads to disk.
 *
 * Retries never create a second job: a POST is sent again only when it certainly never reached the server (DNS, a
 * refused connect) or the API explicitly rejected it before acceptance (429). A POST that failed after it may have
 * been sent (a timeout, a reset, a 5xx) is reported, not repeated. A GET (a poll, a download) is idempotent and is
 * retried on network failures, 429 and 5xx.
 *
 * Nothing of a call outlives the tool call it belongs to: every request and download takes the call's CallBudget
 * (src/budget.ts) — one deadline for the whole tool call and the caller's own cancellation signal — and every attempt's
 * timeout and every retry sleep (Retry-After included) is judged against what remains of it. A non-idempotent request
 * is resent only when the time left also covers the duration of the attempt that was just rejected.
 */
import { randomBytes } from "node:crypto";
import { remainingMs, sleepWithin, WaitEnded } from "./budget.js";
import type { CallBudget } from "./budget.js";
import { mkdir, open, rename, rm } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { join, resolve } from "node:path";
import { COUNTERS } from "./counters.js";
import { zGenerationErrorResponse } from "./generated/zod.gen.js";
import { failedBeforeSending, IdeogramApiError, isNetworkFailure, networkErrorText } from "./errors.js";
import type { ApiErrorDetails } from "./errors.js";
import type { Operation } from "./spec/operations.js";
import { requestBytesRefusal } from "./spec/overlay.js";
import { buildUrl, encodeBody } from "./wire.js";
import type { BodyInput, EncodedBody, QueryValue, Scalar } from "./wire.js";

export interface ClientOptions {
  readonly apiKey: string;
  readonly baseUrl: string;
  /** Hosts images and videos may be downloaded from (a host or any subdomain of it). */
  readonly downloadHosts: readonly string[];
  /** Plain-http downloads, for a loopback test server only. */
  readonly allowHttpDownloads: boolean;
  /** Remote inputs (a URL in a file field) from a loopback test server over plain http, for tests only: relaxes the
   * scheme, the IP-literal and the address checks of the SSRF guard (src/remote-input.ts). Never set by the server. */
  readonly loopbackRemoteInputs: boolean;
  readonly maxRetries: number;
  /** The longest ONE attempt may take (an upload of tens of MB needs minutes); the call's deadline is its CallBudget. */
  readonly requestTimeoutMs: number;
  readonly maxDownloadBytes: number;
  /** The multipart boundary; random unless a test fixes it. */
  readonly boundary?: () => string;
}

export const DEFAULT_BASE_URL = "https://api.ideogram.ai";
export const DEFAULT_DOWNLOAD_HOSTS: readonly string[] = ["ideogram.ai", "d2gu96o5zk2m7w.cloudfront.net"];
export const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
/** A video's cap: a 4K × 15 s MiniMax or a 1080p × 30 s Seedance mp4 is far above an image's 50 MiB (the sizes are
 * estimates from the bit rates — no real video was measured). */
export const MAX_VIDEO_DOWNLOAD_BYTES = 512 * 1024 * 1024;

/** The two ways a 2xx body is refused by the save itself (never a loss): not a file of the kind, or over the cap. */
const SAVE_REFUSALS: ReadonlySet<string> = new Set(["DOWNLOAD_INVALID_TYPE", "DOWNLOAD_TOO_LARGE"]);

/** What a download is expected to be: the result's kind decides the accepted media types and the cap — a video link
 * that answers an image (a placeholder behind a 200) is refused, never saved as the promised mp4. */
export type MediaKind = "image" | "video" | "html";

/** What each kind of file answer accepts: the Accept header, the media types it is saved as (prefix → extension) and
 * the words a refusal names it by. An HTML document (the layerized design's page) is saved as a file, never opened,
 * parsed or run here; the specification declares its body `application/octet-stream`. */
interface KindRule {
  readonly accept: string;
  readonly types: readonly (readonly [string, string])[];
  readonly expected: string;
}

const KINDS: Readonly<Record<MediaKind, KindRule>> = {
  image: {
    accept: "image/*",
    types: [
      ["image/png", "png"],
      ["image/jpeg", "jpg"],
      ["image/jpg", "jpg"],
      ["image/webp", "webp"],
      ["image/svg+xml", "svg"],
      ["image/gif", "gif"],
    ],
    expected: "an image",
  },
  video: { accept: "video/mp4", types: [["video/mp4", "mp4"]], expected: "a video (video/mp4)" },
  html: {
    accept: "text/html, application/octet-stream",
    types: [
      ["text/html", "html"],
      ["application/octet-stream", "html"],
    ],
    expected: "an HTML document (text/html)",
  },
};

export function defaultClientOptions(apiKey: string): ClientOptions {
  return {
    apiKey,
    baseUrl: DEFAULT_BASE_URL,
    downloadHosts: DEFAULT_DOWNLOAD_HOSTS,
    allowHttpDownloads: false,
    loopbackRemoteInputs: false,
    maxRetries: 3,
    requestTimeoutMs: 120_000,
    maxDownloadBytes: MAX_DOWNLOAD_BYTES,
  };
}

/** One call of one operation, its parameters kept in their four locations. */
export interface ApiRequest {
  readonly op: Operation;
  readonly path: Readonly<Record<string, Scalar>>;
  readonly query: Readonly<Record<string, QueryValue>>;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: BodyInput | null;
  readonly dryRun: boolean;
}

export interface ApiResult {
  readonly status: number;
  readonly body: unknown;
}

export interface SavedFile {
  readonly path: string;
  readonly bytes: number;
  readonly contentType: string;
}

type Attempt =
  { readonly kind: "response"; readonly response: Response } | { readonly kind: "network"; readonly error: unknown };

/** The least an attempt is given: a retry does not start when less than this remains of the budget. */
const MIN_ATTEMPT_MS = 1_000;

/** The Retry-After header as whole seconds, whatever its size; undefined when absent or not a positive number. */
function retryAfterSeconds(response: Response): number | undefined {
  const seconds = Number.parseInt(response.headers.get("Retry-After") ?? "", 10);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

function backoffMs(attempt: number, response?: Response): number {
  const after = response === undefined ? undefined : retryAfterSeconds(response);
  return after !== undefined ? after * 1000 : 2 ** attempt * 1000 + Math.random() * 500;
}

function excerpt(text: string): string {
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

function messageOf(body: unknown, fallback: string): string {
  if (body === null || typeof body !== "object") return fallback;
  const record = body as { message?: unknown; error?: unknown; detail?: unknown };
  const candidate = record.message ?? record.error ?? record.detail;
  return typeof candidate === "string" ? candidate : excerpt(JSON.stringify(body));
}

/** The typed error of a non-2xx response: GenerationErrorResponse details on 402/429, the API's message otherwise. */
export async function errorFromResponse(response: Response): Promise<IdeogramApiError> {
  // An unreadable error body still leaves the status: the message falls back to the status text.
  const text = await response.text().catch(() => "");
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  const typed = zGenerationErrorResponse.safeParse(body);
  const details: ApiErrorDetails = typed.success
    ? {
        rejectReason: typed.data.reject_reason,
        maxInflight: typed.data.max_inflight_requests,
        taskCompletionSpeed: typed.data.task_completion_speed,
      }
    : {};
  const message = typed.success ? typed.data.error : messageOf(body, excerpt(text) || response.statusText);
  const code = typed.success ? typed.data.reject_reason.toUpperCase() : `HTTP_${response.status}`;
  return new IdeogramApiError(response.status, code, message, { ...details, retryAfterS: retryAfterSeconds(response) });
}

export class IdeogramClient {
  constructor(readonly options: ClientOptions) {}

  private encode(req: ApiRequest): { url: string; body: EncodedBody | null } {
    const query = req.dryRun ? { ...req.query, dry_run: true } : req.query;
    const url = buildUrl(this.options.baseUrl, req.op.path, req.path, query);
    return { url, body: req.body === null ? null : encodeBody(req.body, this.options.boundary?.()) };
  }

  /** One HTTP attempt within the budget. One timer per bound: when the budget's remainder is the shorter bound, the
   * budget's own signal is the only thing that ends the attempt (it fires at that very instant — a second timer for the
   * same instant would race it); the client's attempt cap gets a timer of its own only when it is the shorter one. The
   * caller's cancellation is part of the budget's signal. */
  private async attempt(
    method: string,
    url: string,
    headers: Record<string, string>,
    body: Uint8Array<ArrayBuffer> | null,
    budget: CallBudget,
  ): Promise<Attempt> {
    const left = remainingMs(budget);
    if (budget.signal.aborted) return { kind: "network", error: budgetEnded(budget.signal, false) };
    if (left <= 0)
      return { kind: "network", error: new BudgetEnded(budget.bound === "wait" ? "wait" : "timeout", false) };
    try {
      // redirect manual: a 3xx is returned as a response, never followed — the download host allow-list is checked on
      // the URL this server asked for, and a hop to another host would skip it.
      const cap = this.options.requestTimeoutMs;
      const signal =
        left <= cap
          ? budget.signal
          : AbortSignal.any([budget.signal, AbortSignal.timeout(Math.max(1, Math.ceil(cap)))]);
      const init: RequestInit = { method, headers, redirect: "manual", signal };
      if (body !== null) init.body = body;
      return { kind: "response", response: await fetch(url, init) };
    } catch (error) {
      return { kind: "network", error: this.budgetCut(budget, error) ?? error };
    }
  }

  /** The budget's end behind a failed attempt or body read, or null when the failure is the attempt's own (its cap). The
   * budget's signal ends an attempt with whatever reason it was aborted with (the SDK passes a string on a client's
   * cancel, the server's limit and a bounded wait a TimeoutError), so the signal's state is read, never the error's shape. */
  private budgetCut(budget: CallBudget, error: unknown): BudgetEnded | null {
    if (budget.signal.aborted) return budgetEnded(budget.signal, true);
    // a belt under the signal rule: an abort of any name past the deadline is the budget's
    if (isAbort(error) && remainingMs(budget) <= 0)
      return new BudgetEnded(budget.bound === "wait" ? "wait" : "timeout", true);
    return null;
  }

  /** Whether a retry — its sleep, then an attempt at least as long as `attemptMs` (the one just made) plus a margin —
   * ends inside the budget. A rejected POST resent with too little time left would be aborted mid-upload: a certain
   * rejection turned into a job that may be running and billed. */
  private fits(budget: CallBudget, wait: number, attemptMs: number): boolean {
    return wait + attemptMs + MIN_ATTEMPT_MS <= remainingMs(budget);
  }

  /** Whether a failed attempt may be sent again without risking a second accepted job. */
  private retryable(idempotent: boolean, result: Attempt): boolean {
    if (result.kind === "network") {
      if (result.error instanceof BudgetEnded) return false; // the call is over: nothing is resent
      return idempotent ? isNetworkFailure(result.error) : failedBeforeSending(result.error);
    }
    const status = result.response.status;
    return status === 429 || (idempotent && status >= 500);
  }

  private networkError(idempotent: boolean, error: unknown): IdeogramApiError {
    if (error instanceof BudgetEnded) return error.toApiError(idempotent);
    const sent = !failedBeforeSending(error);
    const note =
      sent && !idempotent
        ? "; the request may have reached Ideogram, so it was not sent again (it could be billed twice)"
        : "";
    return new IdeogramApiError(0, "NETWORK_ERROR", `Network error: ${networkErrorText(error)}${note}`, { sent });
  }

  /** Sends one request inside the call's budget; resolves with the parsed 2xx body, rejects with a typed IdeogramApiError. */
  async call(req: ApiRequest, budget: CallBudget): Promise<ApiResult> {
    const response = await this.send(req, budget, "application/json");
    return { status: response.status, body: await parseJson(response, req) };
  }

  /** Sends one request whose 200 is a file, not JSON (snap mask answers the mask as image/png): the same send as
   * call() — the body's cap, the 429 and never-sent retries, the typed errors — then the body streamed into `outputDir`
   * under the kind's cap and types, exactly as a download is. A 200 that is not a file of the kind, or over the cap, keeps
   * the save's own code (DOWNLOAD_INVALID_TYPE, DOWNLOAD_TOO_LARGE) with the status it came with; a 200 whose file cannot
   * be written is ANSWER_NOT_SAVED: the operation ran, its answer is lost here (never "may have run"). */
  async callToFile(req: ApiRequest, outputDir: string, budget: CallBudget, kind: MediaKind): Promise<SavedFile> {
    const response = await this.send(req, budget, KINDS[kind].accept);
    try {
      return await this.saveResponse(response, outputDir, budget, kind);
    } catch (error) {
      // the save's own refusals (not a file of the kind, over the cap) say what the answer was; anything else — a failed
      // write, a cut connection, the budget's end mid-body — is the answer lost
      if (error instanceof IdeogramApiError && SAVE_REFUSALS.has(error.code))
        throw new IdeogramApiError(
          response.status,
          error.code,
          `${req.op.id} answered ${response.status}: ${error.message}`,
          { sent: true },
        );
      throw new IdeogramApiError(
        response.status,
        "ANSWER_NOT_SAVED",
        `${req.op.id} answered ${response.status}; its answer could not be saved: ${error instanceof IdeogramApiError ? error.message : networkErrorText(error)}`,
        { sent: true },
      );
    }
  }

  /** The one send loop: the encoded body's cap, every attempt within the budget, a retry on 429 or on a request that
   * never left (a POST that may have reached Ideogram is never resent), the typed error of a failure — and the ok
   * response for the caller to read as JSON or as a file. */
  private async send(req: ApiRequest, budget: CallBudget, accept: string): Promise<Response> {
    const { url, body } = this.encode(req);
    if (body !== null && req.body?.files.length) {
      const refusal = requestBytesRefusal(req.op, body.bytes.byteLength);
      if (refusal !== null) throw new Error(refusal);
    }
    const headers: Record<string, string> = { ...req.headers, "Api-Key": this.options.apiKey, Accept: accept };
    if (body !== null) headers["Content-Type"] = body.contentType;
    const idempotent = req.op.method === "GET";
    for (let attempt = 0; ; attempt++) {
      const begun = budget.clock.now();
      const result = await this.attempt(req.op.method, url, headers, body?.bytes ?? null, budget);
      if (result.kind === "response" && result.response.ok) return result.response;
      const wait = backoffMs(attempt, result.kind === "response" ? result.response : undefined);
      const reserve = idempotent ? 0 : budget.clock.now() - begun; // a POST is resent only with time for an attempt as long as this one
      if (attempt < this.options.maxRetries && this.fits(budget, wait, reserve) && this.retryable(idempotent, result)) {
        COUNTERS.retries += 1;
        if (result.kind === "response") await discard(result.response);
        await sleepWithin(budget, wait);
        continue;
      }
      throw result.kind === "network"
        ? this.networkError(idempotent, result.error)
        : await errorFromResponse(result.response);
    }
  }

  /** Downloads one generated file into `outputDir`, streamed with a byte counter; nothing is left behind on failure. */
  async download(url: string, outputDir: string, budget: CallBudget, kind: MediaKind = "image"): Promise<SavedFile> {
    this.checkDownloadUrl(url);
    const response = await this.fetchDownload(url, budget);
    return this.saveResponse(response, outputDir, budget, kind);
  }

  /** A 2xx response's body as a file of the expected kind: the type and the cap checked, the bytes streamed. */
  private async saveResponse(
    response: Response,
    outputDir: string,
    budget: CallBudget,
    kind: MediaKind,
  ): Promise<SavedFile> {
    const maxBytes = kind === "video" ? MAX_VIDEO_DOWNLOAD_BYTES : this.options.maxDownloadBytes;
    const contentType = (response.headers.get("Content-Type") ?? "").toLowerCase();
    const extension = KINDS[kind].types.find(([prefix]) => contentType.startsWith(prefix))?.[1];
    if (extension === undefined) {
      await response.body?.cancel();
      throw new IdeogramApiError(
        response.status,
        "DOWNLOAD_INVALID_TYPE",
        `Expected ${KINDS[kind].expected}, got: ${contentType || "(missing)"}`,
      );
    }
    const declared = Number.parseInt(response.headers.get("Content-Length") ?? "", 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel();
      throw tooLarge(declared, maxBytes);
    }
    try {
      return await streamToFile(response, outputDir, extension, maxBytes, contentType);
    } catch (error) {
      if (error instanceof IdeogramApiError) throw error;
      // the body is read under the same signal as the request: a cut mid-body is the budget's, or the attempt's own timeout
      const cut = this.budgetCut(budget, error);
      if (cut !== null) throw cut.toApiError(true);
      throw new IdeogramApiError(0, "NETWORK_ERROR", `Download network error: ${networkErrorText(error)}`);
    }
  }

  private checkDownloadUrl(url: string): void {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new IdeogramApiError(0, "INVALID_URL", `Invalid download URL: ${url}`);
    }
    const httpAllowed = this.options.allowHttpDownloads && parsed.protocol === "http:";
    if (parsed.protocol !== "https:" && !httpAllowed) {
      throw new IdeogramApiError(0, "SSRF_BLOCKED", `Only HTTPS downloads allowed, got: ${parsed.protocol}`);
    }
    const host = parsed.hostname.toLowerCase();
    if (!this.options.downloadHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))) {
      throw new IdeogramApiError(0, "SSRF_BLOCKED", `Download host not allowed: ${parsed.hostname}`);
    }
  }

  private async fetchDownload(url: string, budget: CallBudget): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const result = await this.attempt("GET", url, {}, null, budget);
      if (result.kind === "response" && result.response.status >= 300 && result.response.status < 400) {
        await result.response.body?.cancel();
        const location = result.response.headers.get("Location") ?? "unknown";
        throw new IdeogramApiError(
          result.response.status,
          "REDIRECT_BLOCKED",
          `Download redirect blocked (${result.response.status} → ${location})`,
        );
      }
      if (result.kind === "response" && result.response.ok) return result.response;
      const wait = backoffMs(attempt, result.kind === "response" ? result.response : undefined); // Retry-After honoured here too
      if (attempt < this.options.maxRetries && this.fits(budget, wait, 0) && this.retryable(true, result)) {
        COUNTERS.retries += 1;
        if (result.kind === "response") await discard(result.response);
        await sleepWithin(budget, wait);
        continue;
      }
      if (result.kind === "network") {
        if (result.error instanceof BudgetEnded) throw this.networkError(true, result.error);
        throw new IdeogramApiError(0, "NETWORK_ERROR", `Download network error: ${networkErrorText(result.error)}`);
      }
      await result.response.body?.cancel();
      const after = retryAfterSeconds(result.response); // a 429 the budget cannot wait out keeps its Retry-After for the caller
      const retry = after === undefined ? "" : ` (retry after ${after} s)`;
      throw new IdeogramApiError(
        result.response.status,
        "DOWNLOAD_FAILED",
        `Failed to download: ${result.response.status} ${result.response.statusText}${retry}`,
        { retryAfterS: after },
      );
    }
  }
}

const BUDGET_END_TEXT = {
  timeout: "the call's time ran out",
  cancel: "the call was cancelled by the caller",
  wait: "the wait ran out",
} as const;
const BUDGET_END_CODE = { timeout: "CALL_TIMEOUT", cancel: "CANCELLED", wait: "WAIT_TIMEOUT" } as const;

/** The budget ended — the call's limit ran out, the caller cancelled, or the tool's wait ran out — before an attempt or
 * during one. */
class BudgetEnded extends Error {
  constructor(
    readonly why: keyof typeof BUDGET_END_TEXT,
    readonly inFlight: boolean,
  ) {
    super(BUDGET_END_TEXT[why]);
    this.name = "BudgetEnded";
  }

  /** Typed for the caller: a non-idempotent request that was in flight may have reached Ideogram, and says so. */
  toApiError(idempotent: boolean): IdeogramApiError {
    const when = !this.inFlight
      ? " before this request could be made"
      : idempotent
        ? " while the request was in flight"
        : "; the request was in flight and may have reached Ideogram, so it was not sent again (it could be billed twice)";
    return new IdeogramApiError(0, BUDGET_END_CODE[this.why], `${this.message}${when}`, { sent: this.inFlight });
  }
}

/** Which end the budget's signal reports: a bounded wait aborts with WaitEnded, the server's own limit with a TimeoutError,
 * anything else is the caller. */
function budgetEnded(signal: AbortSignal, inFlight: boolean): BudgetEnded {
  const reason: unknown = signal.reason;
  return new BudgetEnded(reason instanceof WaitEnded ? "wait" : isTimeout(reason) ? "timeout" : "cancel", inFlight);
}

function isTimeout(error: unknown): boolean {
  return error instanceof DOMException && error.name === "TimeoutError";
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError");
}

/** Releases a response body this client will not read. Its failure cannot change the outcome (the response is already
 * judged), so it is not reported. */
async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

async function parseJson(response: Response, req: ApiRequest): Promise<unknown> {
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    // The 2xx status arrived, so a POST was accepted; its body (the generation id) is lost with the connection.
    const note =
      req.op.method === "GET"
        ? ""
        : "; Ideogram answered 2xx, so the job may be running and billed — its id did not arrive";
    throw new IdeogramApiError(
      response.status,
      "RESPONSE_READ_FAILED",
      `${req.op.id}: the response body could not be read: ${networkErrorText(error)}${note}`,
    );
  }
  try {
    return JSON.parse(text);
  } catch {
    const note =
      req.op.method === "GET"
        ? ""
        : "; Ideogram answered 2xx, so the job may be running and billed — its id is not in this answer";
    throw new IdeogramApiError(
      response.status,
      "INVALID_JSON",
      `${req.op.id} answered ${response.status} with a non-JSON body: ${excerpt(text)}${note}`,
    );
  }
}

function tooLarge(bytes: number, cap: number): IdeogramApiError {
  const mb = (n: number): string => (n / 1024 / 1024).toFixed(1);
  return new IdeogramApiError(
    200,
    "DOWNLOAD_TOO_LARGE",
    `The file is over ${mb(cap)} MB (${mb(bytes)} MB read); not saved`,
  );
}

/** A new file name in the output directory: ideogram-<ms>-<random>.<ext>. */
export function outputFileName(extension: string): string {
  return `ideogram-${Date.now()}-${randomBytes(4).toString("hex")}.${extension}`;
}

/** Writes the whole chunk: a write may take fewer bytes than offered (FileHandle.write returns bytesWritten). */
async function writeAll(handle: FileHandle, chunk: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < chunk.byteLength) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset);
    if (bytesWritten === 0) throw new Error("the file system accepted no bytes");
    offset += bytesWritten;
  }
}

async function streamToFile(
  response: Response,
  outputDir: string,
  extension: string,
  cap: number,
  contentType: string,
): Promise<SavedFile> {
  const dir = resolve(outputDir);
  await mkdir(dir, { recursive: true });
  const partial = join(dir, `.${outputFileName(extension)}.part`);
  const handle = await open(partial, "wx");
  let bytes = 0;
  try {
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength;
      if (bytes > cap) {
        await reader.cancel();
        throw tooLarge(bytes, cap);
      }
      await writeAll(handle, chunk.value);
    }
    await handle.close();
    const path = join(dir, outputFileName(extension));
    await rename(partial, path);
    return { path, bytes, contentType };
  } catch (error) {
    // The download already failed with `error`; closing and removing the partial file must not replace it.
    await handle.close().catch(() => undefined);
    await rm(partial, { force: true }).catch(() => undefined); // a failed removal must not replace the download's error either
    throw error;
  }
}

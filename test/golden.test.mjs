// The golden scenario: one MCP session against the real server (createServer, driven by the SDK's own Client over its
// in-memory transport) on the fake API, every API answer a provider example (spec/openapi.json, or recorded). The whole
// transcript — each MCP request, every API request it caused with its body, the answer used, the MCP response and the
// files written — is compared with test/golden/session.approved.txt. The steps are data (test/golden/scenario.json).
// Approve a reviewed change: npm run build && node --test --test-update-snapshots test/golden.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { startFakeApi, testContext, PNG } from "./support/fake-api.mjs";
import { mergeSpecs } from "../scripts/spec-merge.mjs";

const { createServer } = await import("../dist/server.js");
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const SPEC = read("../spec/openapi.json");
const SCENARIO = read("./golden/scenario.json");
const { version: VERSION } = read("../package.json");
const APPROVED = fileURLToPath(new URL("./golden/session.approved.txt", import.meta.url));
const TOOLS_LIST_LIMIT = 144 * 1024; // the schema budget of docs/DESIGN-ideogram-v2.md section 5
const BYTES = {
  png: { data: PNG, type: "image/png" },
  ...Object.fromEntries(
    Object.entries(SCENARIO.bytes).map(([k, v]) => [k, { data: Buffer.from(v.hex, "hex"), type: v.type }]),
  ),
};

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const fileLine = (bytes) => `<${bytes.length} bytes sha256:${hash(bytes)}>`;
const sortKeys = (v) =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v !== null && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sortKeys(v[k])]),
        )
      : v;
const pretty = (value) => JSON.stringify(sortKeys(value), null, 2);
const indent = (text, pad = "    ") => text.replace(/^/gm, pad);

/** The provider's example with every http(s) URL moved onto the fake API: the origin replaced, path and query kept. */
function onFakeOrigin(value, base) {
  if (typeof value === "string") return value.replace(/^https?:\/\/[^/?#]+/, base);
  if (Array.isArray(value)) return value.map((v) => onFakeOrigin(v, base));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, onFakeOrigin(v, base)]));
}

/** One scripted answer: what the fake API sends, and the words the transcript names it by. */
function answerOf(spec, base) {
  const status = spec.status ?? 200;
  const headers = spec.headers ?? {};
  const named = [status === 200 ? null : `status ${status}`, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
  if (spec.bytes !== undefined) {
    const file = BYTES[spec.bytes];
    const http = { status, headers: { "content-type": file.type, ...headers }, body: file.data };
    return { http, label: [...named, `bytes ${spec.bytes}`].filter(Boolean).join(", ") };
  }
  const json =
    spec.example !== undefined ? SPEC.components.schemas[spec.example].example : SCENARIO.recorded[spec.recorded];
  const source = spec.example !== undefined ? `example ${spec.example}` : spec.recorded && `recorded ${spec.recorded}`;
  const http = json === undefined ? { status, headers } : { status, headers, json: onFakeOrigin(json, base) };
  return { http, label: [...named, source].filter(Boolean).join(", ") };
}

function multipartLines(body, type) {
  const boundary = type.split("boundary=")[1];
  const parts = body.toString("latin1").split(`--${boundary}`).slice(1, -1);
  return parts.map((part) => {
    const [head, ...rest] = part.slice(2).split("\r\n\r\n");
    const value = Buffer.from(rest.join("\r\n\r\n").slice(0, -2), "latin1");
    const name = /name="([^"]*)"/.exec(head)[1];
    const file = /filename="([^"]*)"/.exec(head)?.[1];
    const partType = /Content-Type: (.*)/i.exec(head)?.[1];
    const shown = file === undefined ? value.toString("utf8") : fileLine(value);
    return `part ${name}${file === undefined ? "" : ` (file ${file})`}${partType ? ` ${partType}` : ""}: ${shown}`;
  });
}

function bodyLines(body, type = "") {
  if (body.length === 0) return [];
  if (type.startsWith("multipart/form-data")) return multipartLines(body, type);
  if (type.startsWith("application/json")) return pretty(JSON.parse(body.toString())).split("\n");
  return [fileLine(body)];
}

function requestLines(req, label) {
  const type = req.headers["content-type"];
  const head = [`API ${req.method} ${req.url}`, `  api-key: ${req.headers["api-key"] ? "sent" : "absent"}`];
  if (type !== undefined) head.push(`  content-type: ${type}`);
  return [...head, ...bodyLines(req.body, type).map((l) => `  ${l}`), `  answer: ${label ?? "none scripted"}`];
}

function contentLine(item) {
  if (item.type === "text") return `text:\n${indent(item.text)}`;
  if (item.type === "image") return `image: <${item.mimeType} ${fileLine(Buffer.from(item.data, "base64")).slice(1)}`;
  return `${item.type}:\n${indent(pretty(item))}`;
}

function responseLines(result) {
  const lines = result.content.map(contentLine);
  if (result.structuredContent !== undefined)
    lines.push(`structuredContent:\n${indent(pretty(result.structuredContent))}`);
  lines.push(`isError: ${result.isError === true}`);
  return lines.map((l) => `MCP ${l}`);
}

/** The files a step added to the output directory: name, size and hash. */
async function newFiles(dir, seen) {
  const names = (await readdir(dir).catch(() => [])).filter((n) => !seen.has(n));
  const lines = [];
  for (const name of names) {
    seen.add(name);
    const bytes = await readFile(join(dir, name));
    lines.push(`FILE ${name} ${fileLine(bytes)}`);
  }
  return lines;
}

/** One MCP session through every step; returns the transcript before normalising. */
async function runSession(api, script, root) {
  const out = join(root, "out");
  const ctx = await testContext(api.base, out);
  const client = new Client({ name: "golden", version: "0.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([createServer(ctx).connect(serverSide), client.connect(clientSide)]);
  const blocks = [];
  const seen = new Set();
  let listed = 0;
  try {
    for (const [n, step] of SCENARIO.steps.entries()) {
      const lines = [`## ${n + 1}. ${step.title}`];
      if (step.step === "initialize") lines.push(...initializeLines(client));
      if (step.step === "tools/list") {
        const tools = await client.listTools();
        listed = Buffer.byteLength(JSON.stringify(tools));
        lines.push("MCP tools/list", JSON.stringify(tools, null, 2), `compact bytes: ${listed}`);
      }
      if (step.step === "call") lines.push(...(await callLines(client, api, script, step, root)));
      if (step.step === "merge") lines.push(...mergeLines(step));
      lines.push(...(await newFiles(out, seen)));
      blocks.push(lines.join("\n"));
    }
  } finally {
    await client.close();
  }
  return { text: `${blocks.join("\n\n")}\n`, listed };
}

function initializeLines(client) {
  return [
    "MCP initialize",
    `server: ${pretty(client.getServerVersion())}`,
    `capabilities: ${pretty(client.getServerCapabilities())}`,
  ];
}

async function callLines(client, api, script, step, root) {
  const args = JSON.parse(JSON.stringify(step.arguments).replaceAll("<in>", join(root, "in")));
  const first = api.requests.length;
  script.queue = step.answers.map((a) => answerOf(a, api.base));
  script.used = [];
  const result = await client.callTool({ name: step.tool, arguments: args });
  const sent = api.requests.slice(first).flatMap((req, i) => requestLines(req, script.used[i]));
  return [`MCP tools/call ${step.tool}`, indent(pretty(step.arguments), "  "), ...sent, ...responseLines(result)];
}

/** The merge of the step's own published files (scripts/spec-merge.mjs): each operation's effective security, or the refusal. */
function mergeLines(step) {
  try {
    const doc = mergeSpecs({ earlier: step.earlier, sources: step.sources, date: "2026-12-24" });
    const ops = Object.entries(doc.paths).flatMap(([path, item]) =>
      Object.entries(item).map((entry) => [path, ...entry]),
    );
    return ops.map(
      ([path, m, op]) =>
        `MERGE ${m.toUpperCase()} ${path}: security ${JSON.stringify(op.security ?? doc.security ?? null)}`,
    );
  } catch (error) {
    return [`MERGE refused: ${error.message}`];
  }
}

/** What really varies between runs: the fake API's port, the temporary directory, a saved file's time and random. */
function normalise(text, base, roots) {
  let out = text.replaceAll(base, "<api>");
  for (const root of roots) out = out.replaceAll(root, "<tmp>");
  return out
    .replace(/ideogram-\d{13}-[0-9a-f]{8}\./g, "ideogram-<ms>-<random>.")
    .replaceAll(`"version": "${VERSION}"`, `"version": "<package version>"`);
}

test("the golden session: the whole transcript is the approved one", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "ideogram-golden-"));
  const script = { queue: [], used: [] };
  const api = await startFakeApi(() => {
    const next = script.queue.shift();
    script.used.push(next?.label);
    return next?.http ?? { status: 599, json: { error: "the scenario scripted no answer" } };
  });
  try {
    await mkdir(join(root, "in"));
    for (const [name, kind] of Object.entries(SCENARIO.inputs))
      await writeFile(join(root, "in", name), BYTES[kind].data);
    const { text, listed } = await runSession(api, script, root);
    assert.ok(listed <= TOOLS_LIST_LIMIT, `tools/list is ${listed} bytes, over ${TOOLS_LIST_LIMIT}`);
    const approved = normalise(text, api.base, [await realpath(root), root]);
    t.assert.fileSnapshot(approved, APPROVED, { serializers: [(v) => v] });
  } finally {
    await api.close();
    await rm(root, { recursive: true, force: true });
  }
});

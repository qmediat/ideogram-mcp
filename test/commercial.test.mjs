// The stored-data verdict of an operation whose answer IS the file (snap mask's image/png): saved as a download is, a
// lost or refused answer said as what it is, and a POST that may have run never resent.
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { z } from "zod/v4";
import { startFakeApi, testContext, tool, PNG } from "./support/fake-api.mjs";

const dir = await mkdtemp(join(tmpdir(), "ideogram-commercial-"));
const png = join(dir, "ad.png");
await writeFile(png, PNG);
after(() => rm(dir, { recursive: true, force: true }));

const accepted = (id) => ({ json: { generation_id: id, created: "2026-10-07T00:00:00Z" } });
const pending = (id) => ({ json: { generation_id: id, status: "pending", created: "2026-10-07T00:00:00Z" } });
const text = (r) => r.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");

async function call(name, args, handler = (req) => (req.method === "POST" ? accepted("c1") : pending("c1"))) {
  const api = await startFakeApi((req, n) => handler(req, n, api));
  try {
    const ctx = await testContext(api.base, join(dir, `out-${Math.random().toString(16).slice(2)}`));
    const result = await (await tool(name)).handler(ctx, args);
    return { result, requests: api.requests, ctx };
  } finally {
    await api.close();
  }
}

test("ideogram_snap_mask saves the PNG the operation answers with; an answer of another type or a failure is said", async () => {
  const snapped = await call("ideogram_snap_mask", { image: png, mask: png }, () => ({
    status: 200,
    headers: { "content-type": "image/png" },
    body: PNG,
  }));
  assert.equal(snapped.requests[0].url, "/v1/snap-mask");
  assert.match(
    snapped.requests[0].body.toString("latin1"),
    /name="image"; filename="image.png"[\s\S]*name="mask"; filename="mask.png"/,
  );
  assert.match(text(snapped.result), /^Saved: .*\.png \(0\.00 MB, image\/png\)$/);
  assert.equal((await readdir(snapped.ctx.outputDir)).length, 1);
  assert.equal(snapped.result.content.length, 1, "no inline content unless asked");
  const inline = await call("ideogram_snap_mask", { image: png, mask: png, inline_images: true }, () => ({
    status: 200,
    headers: { "content-type": "image/png" },
    body: PNG,
  }));
  assert.equal(inline.result.content.length, 2, "asked, the mask comes back as image content too");
  assert.equal(inline.result.content[1].type, "image");
  assert.equal(inline.result.content[1].mimeType, "image/png");
  const snapSchema = z.toJSONSchema((await tool("ideogram_snap_mask")).inputSchema, {
    io: "input",
    unrepresentable: "any",
  });
  assert.equal(snapSchema.properties.wait_s, undefined, "a synchronous file answer takes no wait");
  assert.doesNotMatch(
    snapSchema.properties.image.description,
    /asset/,
    "snap mask's image sentence names no asset form",
  );
  for (const n of ["ideogram_magic_prompt", "ideogram_provenance", "ideogram_layerize_logos"])
    assert.equal(
      z.toJSONSchema((await tool(n)).inputSchema, { io: "input", unrepresentable: "any" }).properties.wait_s,
      undefined,
      `${n} answers within the call: no wait_s`,
    );
  assert.ok(
    z.toJSONSchema((await tool("ideogram_ad_resizer")).inputSchema, { io: "input", unrepresentable: "any" }).properties
      .wait_s,
    "a job keeps its wait",
  );
  const magicSchema = z.toJSONSchema((await tool("ideogram_magic_prompt")).inputSchema, {
    io: "input",
    unrepresentable: "any",
  });
  assert.match(
    magicSchema.properties.aspect_ratio.description,
    /AUTO .* with an x/,
    "magic prompt's own aspect sentence, not the tool family's colon",
  );
  assert.match(
    (await tool("ideogram_snap_mask")).description,
    /as is for ideogram_remove_object \(white = the region to remove\)[\s\S]*invert it for ideogram_inpaint/,
    "the mask colours as the two operations define them",
  );
  assert.ok(snapSchema.properties.inline_images, "but it can be returned inline");
  let n429 = 0;
  const retried = await call("ideogram_snap_mask", { image: png, mask: png }, () =>
    n429++ === 0
      ? { status: 429, headers: { "retry-after": "0" }, json: { error: "slow down" } }
      : { status: 200, headers: { "content-type": "image/png" }, body: PNG },
  );
  assert.equal(retried.requests.length, 2, "a 429 is retried as on every call");
  assert.match(text(retried.result), /^Saved: /);
  const fileDir = join(dir, "snap-not-a-dir");
  await writeFile(fileDir, "x");
  const api2 = await startFakeApi(() => ({ status: 200, headers: { "content-type": "image/png" }, body: PNG }));
  try {
    const ctx2 = await testContext(api2.base, join(fileDir, "out"));
    const lost = await (await tool("ideogram_snap_mask")).handler(ctx2, { image: png, mask: png });
    assert.equal(lost.isError, true);
    assert.match(
      text(lost),
      /answered 200; its answer could not be saved: .*\nThe operation ran and answered; the file is lost here\. Sending it again runs it again\./,
      "a lost answer is said as what it is, never as may have run",
    );
    assert.doesNotMatch(text(lost), /MAY have run/);
  } finally {
    await api2.close();
  }
  const json = await call("ideogram_snap_mask", { image: png, mask: png }, () => ({ json: { error: "unexpected" } }));
  assert.equal(json.result.isError, true);
  assert.match(
    text(json.result),
    /^ideogram_snap_mask: post_snap_mask answered 200: Expected an image, got: application\/json\nThe operation ran and answered, with no file this server keeps\.$/,
    "an answer that is no file is said as such, never as a lost file",
  );
  assert.doesNotMatch(text(json.result), /Sending it again runs it again|MAY have run/);
  const refused = await call("ideogram_snap_mask", { image: png, mask: png }, () => ({
    status: 400,
    json: { error: "mask size" },
  }));
  assert.match(text(refused.result), /ideogram_snap_mask: Ideogram API error HTTP_400 \(400\): mask size/);
  assert.doesNotMatch(text(refused.result), /MAY have run/);
  const down = await call("ideogram_snap_mask", { image: png, mask: png }, () => ({
    status: 503,
    json: { error: "down" },
  }));
  assert.match(text(down.result), /MAY have run — send it again only if the answer is not in the output directory/);
  assert.equal(down.requests.length, 1, "a POST that may have run is never resent");
  const raw = await call(
    "ideogram_api",
    {
      operation: "post_snap_mask",
      files: [
        { field: "image", path: png },
        { field: "mask", path: png },
      ],
    },
    () => ({ status: 200, headers: { "content-type": "image/png" }, body: PNG }),
  );
  assert.match(
    text(raw.result),
    /^Saved: .*\.png \(0\.00 MB, image\/png\)\npost_snap_mask is not in Ideogram's published specification since/,
    "the raw call saves a file answer the same way (and says the operation is unlisted)",
  );
  const missing = await call("ideogram_snap_mask", { image: png }).catch((e) => e);
  assert.match(
    missing.message,
    /ideogram_snap_mask refuses the input:\nmask: /,
    "both files are required by the schema",
  );
});

// The tools' verdicts the golden session does not reach: private sent as true unless the caller sets it and an image
// flagged unsafe never fetched (publication), a quote that says what the dry run leaves out and the refusal of a run
// whose result would be lost (money), a URL input fetched under its field's limit, a saved file of the promised kind,
// and the inline cap below the base64 limit.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { startFakeApi, testContext, tool, PNG } from "./support/fake-api.mjs";

const dir = await mkdtemp(join(tmpdir(), "ideogram-tools-"));
after(() => rm(dir, { recursive: true, force: true }));
const png = join(dir, "source.png");
await writeFile(png, PNG);

const accepted = (id) => ({ json: { generation_id: id, seed: 1 } });
const pending = (id) => ({ json: { generation_id: id, status: "pending", created: "2026-10-07T00:00:00Z" } });

/** Runs one tool call against a fake API; the handler answers each request. `__BASE__` in an argument is the fake server. */
async function call(name, args, handler = (req) => (req.method === "POST" ? accepted("g") : pending("g"))) {
  const api = await startFakeApi((req, n) => handler(req, n, api));
  try {
    const ctx = await testContext(api.base, join(dir, `out-${Math.random().toString(16).slice(2)}`));
    const withBase = JSON.parse(JSON.stringify(args).replaceAll("__BASE__", api.base));
    const result = await (await tool(name)).handler(ctx, withBase);
    return { result, requests: api.requests, ctx, api };
  } finally {
    await api.close();
  }
}

const text = (result) => result.content.map((c) => c.text).join("\n");
const sentJson = (requests) => JSON.parse(requests[0].body.toString());

test("ideogram_quote prices exactly the tool's call with dry_run and refuses describe locally", async () => {
  const priceQuote = {
    object: "price_quote",
    billing_identifier: "ideogram-3-turbo",
    quantity: 1,
    usd_micros: 30000,
    credit_millis: 30,
    qualifier: "exact",
  };
  const { requests, result } = await call(
    "ideogram_quote",
    { tool: "ideogram_generate", arguments: { prompt: "x", rendering_speed: "TURBO" } },
    () => ({ json: priceQuote }),
  );
  assert.equal(requests[0].url, "/v2/image/generate/ideogram-3?dry_run=true");
  assert.deepEqual(
    sentJson(requests),
    { prompt: "x", rendering_speed: "turbo", private: true, async: true },
    "exactly the request the tool would send",
  );
  assert.match(text(result), /0\.030000 USD exact/);
  assert.match(text(result), /Nothing was generated or billed/);
  const audio = await call(
    "ideogram_quote",
    { tool: "ideogram_video_text", arguments: { prompt: "x", duration: 4, generate_audio: true } },
    () => ({ json: { ...priceQuote, usd_micros: 924000, credit_millis: 924 } }),
  );
  assert.match(
    text(audio.result),
    /0\.924000 USD exact; the dry run does not price generate_audio \(Ideogram: an audio track roughly doubles the cost\)\./,
    "a quote with audio asked says what the dry run leaves out",
  );
  const silent = await call(
    "ideogram_quote",
    { tool: "ideogram_video_text", arguments: { prompt: "x", duration: 4 } },
    () => ({ json: { ...priceQuote, usd_micros: 924000, credit_millis: 924 } }),
  );
  assert.doesNotMatch(text(silent.result), /generate_audio/, "no caveat when no audio was asked");
  const describe = await call("ideogram_quote", { tool: "ideogram_describe", arguments: { image: png } });
  assert.equal(describe.result.isError, true);
  assert.match(text(describe.result), /does not declare dry_run/);
});

test("ideogram_api refuses async: false for a run (its result would arrive only in the POST answer) and quotes it with dry_run", async () => {
  const api = await startFakeApi(() => accepted("g"));
  try {
    const ctx = await testContext(api.base, dir);
    await assert.rejects(
      async () =>
        (await tool("ideogram_api")).handler(ctx, {
          operation: "post_generate_image_v2_ideogram_v3",
          params: { body: { prompt: "x", async: false } },
        }),
      /async: false is not served/,
    );
    assert.equal(api.requests.length, 0, "nothing sent");
  } finally {
    await api.close();
  }
  const priceQuote = {
    object: "price_quote",
    billing_identifier: "ideogram-3",
    quantity: 1,
    usd_micros: 60000,
    credit_millis: 60,
    qualifier: "exact",
  };
  const quoted = await call(
    "ideogram_api",
    { operation: "post_generate_image_v2_ideogram_v3", params: { body: { prompt: "x", async: false } }, dry_run: true },
    () => ({ json: priceQuote }),
  );
  assert.equal(quoted.result.isError, undefined, text(quoted.result));
  assert.equal(quoted.requests.length, 1);
  assert.match(quoted.requests[0].url, /dry_run=true/);
});

test("private is sent as true unless the caller says otherwise, on every model that takes it (remove background follows the plan's setting when omitted)", async () => {
  const bg = await call("ideogram_remove_background", { image: png, wait_s: 0 });
  assert.match(bg.requests[0].body.toString("latin1"), /name="private"\r\n\r\ntrue\r\n/);
  const published = await call("ideogram_replace_background", {
    image: png,
    prompt: "a beach",
    private: false,
    wait_s: 0,
  });
  assert.match(
    published.requests[0].body.toString("latin1"),
    /name="private"\r\n\r\nfalse\r\n/,
    "the caller's false goes through",
  );
  const gen = await call("ideogram_generate", { prompt: "x", wait_s: 0 });
  assert.deepEqual(sentJson(gen.requests), { prompt: "x", private: true, async: true });
  const noField = await call("ideogram_remove_object", { image: png, mask: png, wait_s: 0 });
  assert.doesNotMatch(
    noField.requests[0].body.toString("latin1"),
    /name="private"/,
    "remove object takes no private field: nothing is invented",
  );
  const raw = await call("ideogram_api", {
    operation: "post_remove_background_v2",
    files: [{ field: "image", path: png }],
    params: { body: {} },
    wait_s: 0,
  });
  assert.doesNotMatch(
    raw.requests[0].body.toString("latin1"),
    /name="private"/,
    "ideogram_api sends what the caller gave",
  );
});

test("private: null is 'not set' and becomes true; an image flagged unsafe is not fetched even when a URL comes with it", async () => {
  const nul = await call("ideogram_generate", { prompt: "x", private: null, wait_s: 0 });
  assert.deepEqual(sentJson(nul.requests), { prompt: "x", private: true, async: true });
  const handler = (req, _n, api) => {
    if (req.url.startsWith("/img/")) return { status: 200, headers: { "content-type": "image/png" }, body: PNG };
    if (req.method === "POST") return accepted("s1");
    return {
      json: {
        generation_id: "s1",
        status: "completed",
        created: "2026-10-07T00:00:00Z",
        data: [
          {
            object_type: "image.generation",
            url: `${api.base}/img/flagged.png`,
            prompt: "p",
            resolution: "1024x1024",
            is_image_safe: false,
            seed: 1,
          },
        ],
      },
    };
  };
  const { result, requests } = await call("ideogram_generate", { prompt: "x" }, handler);
  assert.equal(requests.filter((r) => r.url.startsWith("/img/")).length, 0, "nothing downloaded");
  assert.match(text(result), /1 image\(s\) withheld by Ideogram's safety check \(nothing downloaded\)/);
  assert.equal(result.isError, true);
  const withheldDesign = {
    generation_id: "L5",
    status: "completed",
    created: "2026-10-07T00:00:00Z",
    data: [
      {
        object_type: "layerized_image",
        base_image_url: null,
        url: "https://ideogram.ai/d/L5.psd",
        is_image_safe: false,
        resolution: "1024x1024",
        seed: 1,
        text_blocks: [{ text: "X", alignment: "left", formatting: [], x: 0, y: 0, width: 1, height: 1 }],
      },
    ],
  };
  const design = await call("ideogram_generation", { generation_id: "L5", wait_s: 0 }, () => ({
    json: withheldDesign,
  }));
  assert.equal(design.result.isError, true);
  assert.match(
    text(design.result),
    /Design 1 withheld by Ideogram's safety check \(nothing shown, nothing downloaded\)/,
  );
  assert.doesNotMatch(text(design.result), /L5\.psd|Text blocks/, "nothing of a withheld design is shown");
  const { payloadOf } = await import("../dist/lifecycle.js");
  const blocksOnly = payloadOf({ data: [{ object_type: "layerized_image", text_blocks: [{ text: "Y" }] }] });
  assert.equal(blocksOnly.items[0].isImageSafe, true, "text blocks alone count as listed when the flag is absent");
});

test("a file field takes a URL: fetched under the field's limit and sent as the upload the local file would be; a local file that fails stops everything first", async () => {
  const handler = (req) =>
    req.url === "/remote/a.png"
      ? { status: 200, headers: { "content-type": "image/png" }, body: PNG }
      : req.method === "POST"
        ? accepted("u1")
        : pending("u1");
  const { requests } = await call(
    "ideogram_remix",
    { prompt: "x", image: "__BASE__/remote/a.png", wait_s: 0 },
    handler,
  );
  assert.equal(requests[0].url, "/remote/a.png", "the image is fetched first");
  assert.equal(requests[1].url, "/v2/image/remix/ideogram-3");
  assert.match(requests[1].body.toString("latin1"), /name="image"; filename="image.png"\r\nContent-Type: image\/png/);
  const seen = [];
  const typo = await call(
    "ideogram_remix",
    { prompt: "x", image: "__BASE__/remote/a.png", style_reference_images: [join(dir, "missing.png")] },
    (req) => {
      seen.push(req.url);
      return handler(req);
    },
  ).catch((e) => e);
  assert.match(typo.message, /ENOENT|no such file/);
  assert.deepEqual(seen, [], "a failing local file stops the call before any fetch");
  const original = join(dir, "original.png");
  await writeFile(original, PNG);
  const swapped = await call(
    "ideogram_api",
    {
      operation: "post_generate_image_v2_gpt_image2",
      params: { body: { prompt: "x" } },
      files: [
        { field: "images", path: original },
        { field: "images", path: "__BASE__/remote/a.png" },
      ],
      wait_s: 0,
    },
    async (req) => {
      if (req.url === "/remote/a.png") {
        await writeFile(original, Buffer.alloc(64, 1));
        return { status: 200, headers: { "content-type": "image/png" }, body: PNG };
      } // the local file changes while the remote one downloads
      return handler(req);
    },
  );
  const sent = swapped.requests.find((r) => r.url.startsWith("/v2/")).body.toString("latin1");
  assert.equal(
    sent.split(PNG.toString("latin1")).length - 1,
    2,
    "both parts carry the ORIGINAL bytes: the local file was read before any fetch",
  );
  const roomy = await call(
    "ideogram_api",
    {
      operation: "post_generate_image_v2_gpt_image2",
      params: { body: { prompt: "x" } },
      files: [
        { field: "images", path: "__BASE__/remote/a.png" },
        { field: "images", path: "__BASE__/remote/a.png" },
      ],
      wait_s: 0,
    },
    handler,
  );
  assert.equal(
    roomy.requests.filter((r) => r.url === "/remote/a.png").length,
    2,
    "remote inputs are fetched one after another",
  );
  assert.ok(
    roomy.requests.findIndex((r) => r.url === "/remote/a.png") <
      roomy.requests.findIndex((r) => r.url.startsWith("/v2/")),
  );
  const html = await call("ideogram_remix", { prompt: "x", image: "__BASE__/remote/page" }, (req) =>
    req.url === "/remote/page"
      ? { status: 200, headers: { "content-type": "text/html" }, body: "<p>" }
      : accepted("u2"),
  ).catch((e) => e);
  assert.match(html.message, /image: .*is text\/html, not one of image\/png/);
});

test("inline_images: each saved image comes back as image content beside the text; a large one is listed by path only; nothing inline by default", async () => {
  const handler = (req, _n, api) => {
    if (req.url === "/img/small.png") return { status: 200, headers: { "content-type": "image/png" }, body: PNG };
    if (req.url === "/img/big.png")
      return { status: 200, headers: { "content-type": "image/png" }, body: Buffer.alloc(3_750_001, 7) };
    if (req.method === "POST") return accepted("i1");
    return {
      json: {
        generation_id: "i1",
        status: "completed",
        created: "2026-10-07T00:00:00Z",
        data: [
          {
            object_type: "image.generation",
            url: `${api.base}/img/small.png`,
            prompt: "p",
            resolution: "1024x1024",
            is_image_safe: true,
            seed: 1,
          },
          {
            object_type: "image.generation",
            url: `${api.base}/img/big.png`,
            prompt: "p",
            resolution: "4096x4096",
            is_image_safe: true,
            seed: 2,
          },
        ],
      },
    };
  };
  const { result } = await call("ideogram_generate", { prompt: "x", inline_images: true }, handler);
  assert.equal(result.content[0].type, "text");
  assert.match(result.content[0].text, /2 of 2 image\(s\) saved\./);
  assert.match(
    result.content[0].text,
    /Not returned inline: .*\.png is 3750001 bytes, over 3\.75 MB \(3750000 bytes\)/,
  );
  assert.equal(result.content.length, 2, "one image item: the small one");
  assert.deepEqual(result.content[1], { type: "image", data: PNG.toString("base64"), mimeType: "image/png" });
  const plain = await call("ideogram_generate", { prompt: "x" }, handler);
  assert.equal(plain.result.content.length, 1, "text only by default");
  const collected = await call("ideogram_generation", { generation_id: "i1", wait_s: 0, inline_images: true }, handler);
  assert.equal(collected.result.content.length, 2);
  const raw = await call(
    "ideogram_api",
    { operation: "post_generate_image_v2_ideogram_v3", params: { body: { prompt: "x" } }, inline_images: true },
    handler,
  );
  assert.equal(raw.result.content.length, 2, "ideogram_api inlines the same way");
  const bad = await call("ideogram_generate", { prompt: "x", inline_images: "yes" }).catch((e) => e);
  assert.match(bad.message, /inline_images must be true or false/);
  const many = (req, _n, api) => {
    if (req.url.startsWith("/img/"))
      return {
        status: 200,
        headers: { "content-type": "image/jpg; charset=binary" },
        body: Buffer.alloc(3_000_000, 9),
      };
    if (req.method === "POST") return accepted("i2");
    return {
      json: {
        generation_id: "i2",
        status: "completed",
        created: "2026-10-07T00:00:00Z",
        data: [1, 2, 3, 4].map((n) => ({
          object_type: "image.generation",
          url: `${api.base}/img/${n}.jpg`,
          prompt: "p",
          resolution: "1024x1024",
          is_image_safe: true,
          seed: n,
        })),
      },
    };
  };
  const capped = await call("ideogram_generate", { prompt: "x", inline_images: true }, many);
  assert.equal(capped.result.content.length, 4, "three of four 3 MB images fit under the 10 MB total");
  assert.equal(capped.result.content[1].mimeType, "image/jpeg", "the media type is normalized");
  const svg = (req, _n, api) => {
    if (req.url.startsWith("/img/"))
      return {
        status: 200,
        headers: { "content-type": "image/svg+xml" },
        body: "<svg xmlns='http://www.w3.org/2000/svg'/>",
      };
    if (req.method === "POST") return accepted("i4");
    return {
      json: {
        generation_id: "i4",
        status: "completed",
        created: "2026-10-07T00:00:00Z",
        data: [
          {
            object_type: "image.generation",
            url: `${api.base}/img/v.svg`,
            prompt: "p",
            resolution: "1024x1024",
            is_image_safe: true,
            seed: 1,
          },
        ],
      },
    };
  };
  const vector = await call("ideogram_generate", { prompt: "x", inline_images: true }, svg);
  assert.equal(vector.result.content.length, 1, "an SVG is saved, never inlined as image content");
  assert.match(vector.result.content[0].text, /Not returned inline: .* is image\/svg\+xml, not a raster image/);
  assert.match(capped.result.content[0].text, /would take this result past 10\.00 MB of images/);
});

test("a saved image's Asset line is the whole identifier a later *_asset_identifier input takes; an image link that answers a video is refused", async () => {
  const created = "2026-10-07T00:00:00Z";
  const handler = (req, _n, api) =>
    req.url === "/i/a.png"
      ? { status: 200, headers: { "content-type": "image/png" }, body: PNG }
      : req.url === "/i/v.png"
        ? { status: 200, headers: { "content-type": "video/mp4" }, body: PNG }
        : req.method === "POST"
          ? accepted("g9")
          : {
              json: {
                generation_id: "g9",
                status: "completed",
                created,
                data: [
                  {
                    object_type: "image.generation",
                    url: `${api.base}/i/a.png`,
                    prompt: "p",
                    resolution: "1024x1024",
                    seed: 7,
                    is_image_safe: true,
                    asset_id: "AAAAAAAAAAAAAAAAAAAAAA",
                  },
                  {
                    object_type: "image.generation",
                    url: `${api.base}/i/v.png`,
                    prompt: "p",
                    resolution: "1024x1024",
                    seed: 8,
                    is_image_safe: true,
                  },
                ],
              },
            };
  const { result } = await call("ideogram_generate", { prompt: "p" }, handler);
  assert.match(
    text(result),
    /Saved: .*\.png\n  Resolution: 1024x1024\n  Seed: 7\n  Asset: \{"asset_type":"RESPONSE","asset_id":"AAAAAAAAAAAAAAAAAAAAAA"\} \(an \*_asset_identifier input of a later call\)/,
  );
  assert.match(
    text(result),
    /Not saved: .*v\.png — Expected an image, got: video\/mp4/,
    "an image link that answers a video is refused",
  );
  assert.match(text(result), /^Generation g9 completed\.\n1 of 2 image\(s\) saved\./);
});

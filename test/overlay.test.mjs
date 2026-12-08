// The overlay's anchored rules: each semantic constraint's phrase is still stated by exactly the operations it
// lists (a snapshot update that drops one stops here), and the whole request is bounded.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const { OPERATIONS, operationById, isExposable } = await import("../dist/spec/operations.js");
const { CONSTRAINTS, MB, requestLimitOf, requestBytesRefusal, UNSTATED_REQUEST_BYTES } =
  await import("../dist/spec/overlay.js");

const spec = JSON.parse(readFileSync(new URL("../spec/openapi.json", import.meta.url), "utf8"));
const op = (id) => {
  const found = operationById(id);
  assert.ok(found, `${id} exists`);
  return found;
};

/** The field's description in every body the operation takes (the JSON and the multipart schema may differ: colorways
 * states the masks rule in its JSON body only), with the description of a referenced component. */
function fieldDescription(operation, field) {
  const item = spec.paths[operation.path][operation.method.toLowerCase()];
  const texts = [];
  for (const content of Object.values(item.requestBody?.content ?? {})) {
    const ref = content?.schema?.$ref;
    const property = ref ? spec.components.schemas[ref.split("/").pop()].properties?.[field] : undefined;
    if (!property) continue;
    const target = property.$ref ?? property.allOf?.[0]?.$ref;
    texts.push(
      `${property.description ?? ""} ${target ? (spec.components.schemas[target.split("/").pop()].description ?? "") : ""}`,
    );
    texts.push(spec.components.schemas[ref.split("/").pop()].description ?? ""); // the body's own prose (text layerizer, ghost mannequin state their rules there)
  }
  return texts.length === 0 ? null : texts.join(" ");
}

test("each constraint's anchor phrase is stated by exactly the operations it lists", () => {
  for (const c of CONSTRAINTS) {
    const stating = OPERATIONS.filter(
      (o) => isExposable(o) && c.anchor.phrase.test(fieldDescription(o, c.anchor.field) ?? ""),
    ).map((o) => o.id);
    assert.deepEqual([...c.operations].sort(), stating.sort(), c.id);
  }
});

test("the whole request is bounded: the specification's cap where it states one, this server's 100 MB where it does not", () => {
  const v2 = op("post_generate_image_v2_gpt_image2"); // 16 × 25 MB by field, no stated request cap
  assert.deepEqual(requestLimitOf(v2), { maxBytes: UNSTATED_REQUEST_BYTES, stated: false });
  assert.equal(UNSTATED_REQUEST_BYTES, 100 * MB);
  assert.equal(requestBytesRefusal(v2, 100 * MB), null);
  assert.match(
    requestBytesRefusal(v2, 100 * MB + 1),
    /100\.0 MB; post_generate_image_v2_gpt_image2 takes at most 100 MB \(this server's cap/,
  );
  const stated = OPERATIONS.find((o) => o.facts.requestMaxBytes !== null);
  assert.ok(stated, "the snapshot states a request cap somewhere (the v1 style-reference prose)");
  assert.deepEqual(requestLimitOf(stated), { maxBytes: 50 * MB, stated: true });
  assert.match(requestBytesRefusal(stated, 50 * MB + 1), /the limit Ideogram states for this request/);
});

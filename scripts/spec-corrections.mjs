// The defects of the published files corrected before they are merged (scripts/spec-merge.mjs): each a rule, the
// evidence that it is a defect, and the count of what it corrected — a rule that corrects nothing any more is said
// by the import, so one that outlives its defect is seen and removed.
import { refTarget } from "./spec-lib.mjs";

/** Values that are data, not schemas: never read as a schema node. */
const DATA_KEYS = new Set(["example", "examples", "default", "enum", "const"]);

function resolved(spec, node) {
  const target = refTarget(node.$ref);
  return target === null ? node : spec.components?.[target[0]]?.[target[1]];
}

export const CORRECTIONS = [
  {
    id: "float-written-as-string",
    why: "a float field is written `type: string, title: float` (the snapshot of 2026-10-07 had each as `type: number, format: float`; its default and its description are numbers)",
    applies: (node) => node.title === "float" && node.type === "string",
    fix: (node) => {
      node.type = "number";
      node.format = "float";
      delete node.title;
    },
  },
  {
    id: "default-written-as-number",
    why: "a default beside a reference to a string enum is written as a number the enum does not hold, its text the enum does (texture_size: 4096 for `4096`, `8192`)",
    applies: (node, spec) => {
      const target = node.$ref === undefined ? null : resolved(spec, node);
      return (
        typeof node.default === "number" &&
        Array.isArray(target?.enum) &&
        !target.enum.includes(node.default) &&
        target.enum.includes(String(node.default))
      );
    },
    fix: (node) => {
      node.default = String(node.default);
    },
  },
];

/** Corrects `spec` in place; returns the count of nodes each rule corrected, by rule id. */
export function correctSpec(spec) {
  const counts = new Map(CORRECTIONS.map((rule) => [rule.id, 0]));
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (node === null || typeof node !== "object") return;
    for (const rule of CORRECTIONS) {
      if (!rule.applies(node, spec)) continue;
      rule.fix(node);
      counts.set(rule.id, counts.get(rule.id) + 1);
    }
    for (const [key, value] of Object.entries(node)) if (!DATA_KEYS.has(key)) visit(value);
  };
  visit(spec);
  return counts;
}

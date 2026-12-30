/** The JSON Schema subset that needs may use. Unknown keywords are rejected by the linter. */
export const KEYWORDS = new Set(["$schema", "$id", "title", "description", "type", "properties", "required", "additionalProperties",
  "items", "enum", "minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems", "pattern", "anyOf", "examples", "x-alias", "x-coerce"]);

const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
function isType(v, t) {
  if (t === "integer") return typeof v === "number" && Number.isSafeInteger(v);
  if (t === "number") return typeof v === "number" && Number.isFinite(v);
  return typeOf(v) === t;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const length = (s) => [...s].length;

export function validate(schema, value, path = "", errors = []) {
  const at = path || "input";
  const fail = (m) => { errors.push(`${at} ${m}`); };
  if (schema.type !== undefined) {
    const types = [].concat(schema.type);
    if (!types.some((t) => isType(value, t))) { fail(`must be ${types.join(" or ")}`); return errors; }
  }
  if (schema.enum && !schema.enum.some((e) => same(e, value))) fail(`must be one of ${schema.enum.join(", ")}`);
  if (typeof value === "string") {
    if (schema.minLength !== undefined && length(value) < schema.minLength) fail(schema.minLength === 1 ? "must not be empty" : `must have at least ${schema.minLength} characters`);
    if (schema.maxLength !== undefined && length(value) > schema.maxLength) fail(`must have at most ${schema.maxLength} characters`);
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) fail(`must match ${schema.pattern}`);
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) fail(`must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) fail(`must be at most ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) fail(`must have at least ${schema.minItems} item(s)`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`must have at most ${schema.maxItems} item(s)`);
    if (schema.items) value.forEach((v, i) => validate(schema.items, v, path ? `${path}.${i}` : `${i}`, errors));
  }
  if (typeOf(value) === "object") {
    const props = schema.properties ?? {};
    for (const r of schema.required ?? []) if (!has(value, r)) errors.push(`${path ? `${path}.` : ""}${r} is required`);
    for (const [k, v] of Object.entries(value)) {
      const p = path ? `${path}.${k}` : k;
      if (has(props, k)) validate(props[k], v, p, errors);
      else if (schema.additionalProperties === false) errors.push(`${p} is not a known field`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === "object") validate(schema.additionalProperties, v, p, errors);
    }
  }
  if (schema.anyOf && !schema.anyOf.some((s) => validate(s, value, path).length === 0)) {
    const names = schema.anyOf.map((s) => s.required?.join(" and ")).filter(Boolean);
    fail(names.length ? `needs ${names.join(" or ")}` : "does not match any allowed form");
  }
  return errors;
}

/** Drop undefined and null fields, and wrap single values where the need asks for a list. */
export function normalize(schema, input) {
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined || v === null) continue;
    out[k] = schema.properties?.[k]?.["x-coerce"] === "array" && !Array.isArray(v) ? [v] : v;
  }
  return out;
}

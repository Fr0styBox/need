/** The provider template language: data in, data out. No code runs, ever. */
export const MISSING = Symbol("missing");

const EXPR = /\{\{([^{}]+)\}\}/g;
const WHOLE = /^\{\{([^{}]+)\}\}$/;

export class TemplateError extends Error {}

export function lookup(ctx, path) {
  let v = ctx;
  for (const key of path.split(".")) {
    if (v === null || typeof v !== "object") return MISSING;
    if (!Object.prototype.hasOwnProperty.call(v, key)) return MISSING;
    if (Array.isArray(v) && !/^\d+$/.test(key)) return MISSING;
    v = v[key];
  }
  return v === undefined || v === null ? MISSING : v;
}

export function toText(v) {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

const utf8 = (s) => new TextEncoder().encode(s);
function base64(s) {
  let bin = "";
  for (const b of utf8(s)) bin += String.fromCharCode(b);
  return btoa(bin);
}
function toNumber(v) {
  const s = toText(v).trim();
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s)) throw new TemplateError(`"${s.slice(0, 40)}" is not a number`);
  return Number(s);
}
/** Split "Asha <asha@example.com>". Plain string steps, so a strange input cannot make it slow. */
function address(v) {
  const text = toText(v).trim();
  const at = text.lastIndexOf("<");
  const email = at >= 0 && text.endsWith(">") ? text.slice(at + 1, -1).trim() : "";
  if (!email) return { email: text, name: "" };
  const name = text.slice(0, at).trim();
  return { email, name: name.length > 1 && name.startsWith('"') && name.endsWith('"') ? name.slice(1, -1).trim() : name };
}

/** name -> (value, argument, ctx). A filter may return MISSING. `default` is handled apart. */
export const FILTERS = {
  string: (v) => toText(v),
  number: (v) => toNumber(v),
  lower: (v) => toText(v).toLowerCase(),
  upper: (v) => toText(v).toUpperCase(),
  trim: (v) => toText(v).trim(),
  json: (v) => JSON.stringify(v),
  base64: (v) => base64(toText(v)),
  join: (v, a = ",") => (Array.isArray(v) ? v.map(toText).join(a) : toText(v)),
  remove: (v, a = "") => (a ? toText(v).split(a).join("") : toText(v)),
  first: (v) => (Array.isArray(v) ? (v.length ? v[0] : MISSING) : v),
  get: (v, a, ctx) => {
    const key = lookup(ctx, a ?? "");
    return key === MISSING ? MISSING : lookup({ v }, `v.${toText(key)}`);
  },
  addr_email: (v) => address(v).email,
  addr_name: (v) => address(v).name || MISSING,
  path: (v) => new SafePath(toText(v)),
  token: (v) => {
    if (!/^[A-Za-z0-9_:-]+$/.test(toText(v))) throw new TemplateError("the token holds a character that is not allowed");
    return new SafePath(toText(v), true);
  },
};

/** A value that may hold "/" in a URL path (owner/repo), or a token that is already safe as it is. */
class SafePath {
  constructor(text, raw = false) { this.text = text; this.raw = raw; }
}

function parse(expr) {
  const [path, ...rest] = expr.split("|").map((s) => s.trim());
  const filters = rest.map((f) => {
    const i = f.indexOf(":");
    return i < 0 ? [f, undefined] : [f.slice(0, i).trim(), f.slice(i + 1)];
  });
  return { path, filters };
}

function evaluate(expr, ctx) {
  const { path, filters } = parse(expr);
  let v = lookup(ctx, path);
  for (const [name, arg] of filters) {
    if (name === "default") { if (v === MISSING) v = arg ?? ""; continue; }
    if (name === "else") { if (v === MISSING) v = lookup(ctx, arg ?? ""); continue; }
    const fn = Object.prototype.hasOwnProperty.call(FILTERS, name) ? FILTERS[name] : null;
    if (!fn) throw new TemplateError(`unknown filter "${name}"`);
    if (v !== MISSING) v = fn(v, arg, ctx);
  }
  return v;
}

function encodeSegment(s) {
  if (s === "." || s === ".." || s === "") throw new TemplateError("a value used in a URL path may not be empty, \".\" or \"..\"");
  return encodeURIComponent(s);
}

/** Render a value. Object keys and list items whose value is missing are left out. */
export function render(node, ctx) {
  if (typeof node === "string") {
    const whole = WHOLE.exec(node);
    if (whole) {
      const v = evaluate(whole[1], ctx);
      return v instanceof SafePath ? v.text : v;
    }
    let missing = false;
    const out = node.replace(EXPR, (_, e) => {
      const v = evaluate(e, ctx);
      if (v === MISSING) { missing = true; return ""; }
      return v instanceof SafePath ? v.text : toText(v);
    });
    return missing ? MISSING : out;
  }
  if (Array.isArray(node)) return node.map((n) => render(n, ctx)).filter((v) => v !== MISSING);
  if (node === null || typeof node !== "object") return node;

  if ("$if" in node) {
    const v = lookup(ctx, node.$if);
    if (v === MISSING || v === false || v === "" || (Array.isArray(v) && !v.length)) return MISSING;
    if ("$then" in node) return render(node.$then, ctx);
  }
  if ("$first" in node) {
    for (const n of node.$first) { const v = render(n, ctx); if (v !== MISSING) return v; }
    return MISSING;
  }
  if ("$each" in node) {
    const list = lookup(ctx, node.$each);
    if (list === MISSING) return MISSING;
    if (!Array.isArray(list)) throw new TemplateError(`"${node.$each}" is not a list`);
    const keep = node.$where
      ? list.filter((item) => lookup({ ...ctx, item }, node.$where.path) === node.$where.equals)
      : list;
    const items = keep.map((item) => render(node.$as, { ...ctx, item })).filter((v) => v !== MISSING);
    if (node.$join === undefined) return items;
    return items.length ? items.map(toText).join(node.$join) : MISSING;
  }
  const out = {};
  for (const [k, n] of Object.entries(node)) {
    if (k === "$if") continue;
    const v = render(n, ctx);
    if (v !== MISSING) out[k] = v;
  }
  return out;
}

/** Render a URL. Values are percent-encoded, except one that starts the URL (a base address). */
export function renderUrl(tpl, ctx) {
  return tpl.replace(EXPR, (_, e, offset) => {
    const v = evaluate(e, ctx);
    if (v === MISSING) throw new TemplateError(`the URL needs "${parse(e).path}", which has no value`);
    if (offset === 0) return toText(v).replace(/\/+$/, "");
    if (v instanceof SafePath && v.raw) return v.text;
    if (v instanceof SafePath) return v.text.split("/").map(encodeSegment).join("/");
    return encodeSegment(toText(v));
  });
}

/** Every path a template reads. Used by the linter. */
export function references(node, out = new Set()) {
  if (typeof node === "string") {
    for (const m of node.matchAll(EXPR)) {
      const { path, filters } = parse(m[1]);
      out.add(path);
      for (const [n, a] of filters) {
        if ((n === "get" || n === "else") && a) out.add(a);
        if (n !== "default" && n !== "else" && !Object.prototype.hasOwnProperty.call(FILTERS, n)) throw new TemplateError(`unknown filter "${n}"`);
      }
    }
  } else if (Array.isArray(node)) node.forEach((n) => references(n, out));
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k === "$if" || k === "$each") out.add(v);
      else if (k === "$where") out.add(v.path);
      else if (k === "$join") continue;
      else references(v, out);
    }
  }
  return out;
}

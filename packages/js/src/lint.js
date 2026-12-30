/** Checks a provider or need file, and runs the tests written inside a provider file. */
import { Need } from "./core.js";
import { NeedError } from "./errors.js";
import { KEYWORDS, normalize, validate } from "./schema.js";
import { TemplateError, references } from "./template.js";

const CODES = new Set(["rejected", "auth_failed", "rate_limited", "provider_error", "timeout"]);
const has = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);

function checkSchema(s, path, problems) {
  for (const k of Object.keys(s)) if (!KEYWORDS.has(k)) problems.push(`${path} uses "${k}", which Need does not support`);
  if (s.pattern) { try { new RegExp(s.pattern, "u"); } catch { problems.push(`${path} has a broken pattern`); } }
  for (const [k, v] of Object.entries(s.properties ?? {})) checkSchema(v, `${path}.${k}`, problems);
  if (s.items) checkSchema(s.items, `${path}[]`, problems);
}

export function lintNeed(id, def) {
  const problems = [];
  if (!/^[a-z]+(\.[a-z]+)+$/.test(id)) problems.push("the name must look like message.send");
  if (!Number.isInteger(def.version) || def.version < 1) problems.push("version must be a whole number from 1");
  if (!["read", "write", "money"].includes(def.effect)) problems.push('effect must be "read", "write" or "money"');
  if (!def.title) problems.push("title is missing");
  for (const part of ["input", "output"]) {
    if (def[part]?.type !== "object" || def[part].additionalProperties !== false) problems.push(`${part} must be an object with additionalProperties: false`);
    else checkSchema(def[part], part, problems);
  }
  return problems;
}

export function lintProvider(id, p, needs, providerSchema) {
  const problems = providerSchema ? validate(providerSchema, p, id) : [];
  if (problems.length) return problems;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) problems.push("the file name must use small letters, digits and hyphens");
  for (const [name, how] of Object.entries(p.implements)) {
    const at = `${id} ${name}`;
    const def = needs[name];
    if (!def) { problems.push(`${at}: there is no need called "${name}"`); continue; }
    const r = how.request;
    const kinds = ["url", "exec", "mcp"].filter((k) => has(r, k));
    if (kinds.length !== 1) problems.push(`${at}: request needs exactly one of url, exec or mcp`);
    if (["json", "form", "text"].filter((k) => has(r, k)).length > 1) problems.push(`${at}: request may hold only one of json, form or text`);
    let used, usedLater;
    try {
      used = references(r);
      usedLater = references(how.output ?? {}); references(how.errors?.message ?? "");
    } catch (e) { if (!(e instanceof TemplateError)) throw e; problems.push(`${at}: ${e.message}`); continue; }
    for (const ref of used) {
      const [root, key] = ref.split(".");
      if (root === "item") continue;
      if (root === "input") { if (!has(def.input.properties, key)) problems.push(`${at}: the need has no input "${key}"`); }
      else if (root === "secret") { if (!has(p.secrets, key)) problems.push(`${at}: the secret "${key}" is not declared`); }
      else if (root === "settings") { if (!has(p.settings, key)) problems.push(`${at}: the setting "${key}" is not declared`); }
      else problems.push(`${at}: a request cannot read "${ref}"`);
    }
    // Nothing a caller gives may be dropped in silence.
    const read = new Set([...used, ...usedLater].filter((u) => u.startsWith("input.")).map((u) => u.split(".")[1]));
    for (const k of Object.keys(def.input.properties)) {
      const ignored = how.ignores?.includes(k);
      if (!read.has(k) && !ignored) problems.push(`${at}: never uses the input "${k}". Send it, or list it in ignores`);
      if (read.has(k) && ignored) problems.push(`${at}: lists "${k}" in ignores but also uses it`);
    }
    for (const k of [...(how.ignores ?? []), ...(how.requires ?? [])]) if (!has(def.input.properties, k)) problems.push(`${at}: the need has no input "${k}"`);
    for (const k of def.output.required ?? []) if (!has(how.output, k)) problems.push(`${at}: output needs "${k}"`);
    for (const k of Object.keys(how.output ?? {})) if (!has(def.output.properties, k)) problems.push(`${at}: the need has no output "${k}"`);
    for (const c of Object.values(how.errors?.map ?? {})) if (!CODES.has(c)) problems.push(`${at}: errors.map uses the unknown code "${c}"`);
    if (r.url) {
      if (/^http:/.test(r.url)) problems.push(`${at}: the address must use https`);
      if (r.url.startsWith("{{settings.")) { const k = /^\{\{settings\.(\w+)/.exec(r.url)[1]; if (!p.settings?.[k]?.url) problems.push(`${at}: mark the setting "${k}" with "url": true`); }
    }
    if (!how.tests?.some((t) => t.request && !t.error)) problems.push(`${at}: needs at least one test that checks the request and the output`);
  }
  return problems;
}

const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
export const equal = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

/** Compare a request with what a test expects. Returns a list of differences. */
export function compareRequest(want, got) {
  const diff = [];
  const show = (v) => JSON.stringify(v);
  if (want.url && want.url !== got.url) diff.push(`url: expected ${want.url}, got ${got.url}`);
  if ((want.method ?? (want.url ? "POST" : got.method)) !== got.method) diff.push(`method: expected ${want.method ?? "POST"}, got ${got.method}`);
  for (const [k, v] of Object.entries(want.headers ?? {})) if (got.headers[k.toLowerCase()] !== v) diff.push(`header ${k}: expected ${v}, got ${got.headers[k.toLowerCase()]}`);
  if (want.json !== undefined) { const j = got.body ? JSON.parse(got.body) : undefined; if (!equal(want.json, j)) diff.push(`json: expected ${show(want.json)}, got ${show(j)}`); }
  if (want.form !== undefined) { const f = Object.fromEntries(new URLSearchParams(got.body)); if (!equal(want.form, f)) diff.push(`form: expected ${show(want.form)}, got ${show(f)}`); }
  if (want.command !== undefined && !equal(want.command, got.command)) diff.push(`command: expected ${show(want.command)}, got ${show(got.command)}`);
  if (want.arguments !== undefined && !equal(want.arguments, got.args)) diff.push(`arguments: expected ${show(want.arguments)}, got ${show(got.args)}`);
  return diff;
}

/** Run the tests inside one provider file. Nothing goes to the network. */
export async function testProvider(id, registry) {
  const p = registry.providers[id];
  const results = [];
  for (const [name, how] of Object.entries(p.implements)) {
    for (const [i, t] of (how.tests ?? []).entries()) {
      const problems = [];
      let sent;
      const reply = async (req) => { sent = req; const r = t.response; return { status: r.status, headers: r.headers ?? {}, ...(r.json !== undefined ? { text: JSON.stringify(r.json) } : { text: r.text ?? "" }) }; };
      const n = new Need({
        registry, config: { providers: { [id]: { settings: t.settings ?? {} } }, allow: { exec: [id], mcp: [id] }, policy: { retries: 0 } },
        secret: (s) => (has(t.secrets, s) ? t.secrets[s] : p.secrets?.[s] ? `TEST_${s}` : undefined), transports: { http: reply, exec: reply, mcp: reply },
      });
      try {
        const out = await n.need(name, t.input, { provider: id });
        if (t.error) problems.push(`expected the error ${t.error}, but it worked`);
        else if (!equal(t.output, out)) problems.push(`output: expected ${JSON.stringify(t.output)}, got ${JSON.stringify(out)}`);
      } catch (e) {
        if (!(e instanceof NeedError)) throw e;
        if (e.code !== t.error) problems.push(`${t.error ? `expected the error ${t.error}, got ${e.code}` : `failed with ${e.code}`}: ${e.message}`);
      }
      if (t.request) problems.push(...(sent ? compareRequest(t.request, sent) : ["sent nothing"]));
      results.push({ provider: id, need: name, test: i + 1, problems });
    }
  }
  return results;
}
export { normalize };

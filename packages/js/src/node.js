/** Loading need.json, .env values, the registry and signed updates. Node only. */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { Need } from "./core.js";
import { NeedError } from "./errors.js";
import { execTransport, mcpTransport } from "./local.js";
import { lintNeed, lintProvider } from "./lint.js";
import { validate } from "./schema.js";
import { httpTransport } from "./http.js";

const here = dirname(fileURLToPath(import.meta.url));
export const BUILTIN = join(here, "..", "registry.json");
const bad = (m) => new NeedError("bad_config", m);

export function readJson(file) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch (e) { throw bad(`cannot read ${file} (${e.code})`); }
  try { return JSON.parse(text.replace(/^\uFEFF/, "")); } catch (e) { throw bad(`${file} is not valid JSON: ${e.message}`); }
}

/** Build one bundle from a folder that holds needs/ and providers/. */
export function bundleFolder(dir, serial = 0) {
  const load = (sub) => Object.fromEntries(readdirSync(join(dir, sub)).filter((f) => f.endsWith(".json")).sort().map((f) => {
    const { $schema, ...rest } = readJson(join(dir, sub, f));
    return [basename(f, ".json"), rest];
  }));
  return { format: 1, serial, schemas: { provider: readJson(join(dir, "schema/provider.schema.json")), config: readJson(join(dir, "schema/config.schema.json")) }, needs: load("needs"), providers: load("providers") };
}

export function lintBundle(b) {
  return [
    ...Object.entries(b.needs).flatMap(([id, d]) => lintNeed(id, d).map((p) => `${id}: ${p}`)),
    ...Object.entries(b.providers).flatMap(([id, p]) => lintProvider(id, p, b.needs, b.schemas.provider)),
  ];
}

export function loadRegistry({ config = {}, dir = process.cwd() } = {}) {
  let bundle = readJson(BUILTIN);
  const updated = join(dir, ".need", "registry.json");
  if (config.registry?.publicKey && existsSync(updated)) {
    const text = readFileSync(updated);
    if (!checkSignature(text, readFileSync(`${updated}.sig`, "utf8"), config.registry.publicKey)) throw bad(`${updated} does not match its signature. Delete the .need folder and run "need update"`);
    const newer = JSON.parse(text);
    if (newer.serial > bundle.serial) bundle = newer;
  }
  if (bundle.format !== 1) throw bad("this registry needs a newer version of Need");
  for (const folder of config.registry?.local ?? []) {
    for (const f of readdirSync(resolve(dir, folder)).filter((x) => x.endsWith(".json")).sort()) {
      const id = basename(f, ".json");
      const { $schema, ...p } = readJson(resolve(dir, folder, f));
      const problems = lintProvider(id, p, bundle.needs, bundle.schemas.provider);
      if (problems.length) throw bad(`${join(folder, f)}: ${problems.join("; ")}`);
      bundle.providers[id] = p;
    }
  }
  return bundle;
}

/** A small .env reader: KEY=value, comments, quotes. Real environment variables win. */
export function readEnvFile(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line.trim());
    if (!m) continue;
    const v = m[2].trim();
    const end = /^["']/.test(v) ? v.lastIndexOf(v[0]) : 0;
    const note = v.search(/\s#/);
    out[m[1]] = end > 0 ? v.slice(1, end) : note >= 0 ? v.slice(0, note).trim() : v;
  }
  return out;
}

export function loadConfig(file) {
  const path = file || process.env.NEED_CONFIG || join(process.cwd(), "need.json");
  if (!existsSync(path)) { if (file || process.env.NEED_CONFIG) throw bad(`cannot find ${path}`); return { config: {}, dir: process.cwd(), path: null }; }
  const config = readJson(path);
  const schema = readJson(BUILTIN).schemas.config;
  const errors = validate(schema, config, "need.json");
  if (errors.length) throw bad(errors.join("; "));
  return { config, dir: dirname(resolve(path)), path };
}

/** Make a Need with need.json, .env and the installed registry. */
export function createNeed(options = {}) {
  const { config, dir } = options.config && typeof options.config === "object" ? { config: options.config, dir: process.cwd() } : loadConfig(options.config);
  const file = readEnvFile(join(dir, ".env"));
  return new Need({
    registry: options.registry ?? loadRegistry({ config, dir }), config,
    secret: options.secret ?? ((name) => process.env[name] || file[name]),
    transports: { exec: execTransport, mcp: mcpTransport, ...options.transports }, onEvent: options.onEvent,
  });
}

// ---- signed registry updates (Ed25519 over the exact bytes of the bundle)
const SPKI = Buffer.from("302a300506032b6570032100", "hex");
export function newKeys() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { publicKey: publicKey.export({ type: "spki", format: "der" }).subarray(12).toString("base64"), privateKey: privateKey.export({ type: "pkcs8", format: "pem" }) };
}
export const signBytes = (bytes, pem) => sign(null, bytes, createPrivateKey(pem)).toString("base64");
export function checkSignature(bytes, sig, publicKey) {
  const raw = Buffer.from(publicKey, "base64");
  if (raw.length !== 32) throw bad("registry.publicKey is not a valid key");
  return verify(null, bytes, createPublicKey({ key: Buffer.concat([SPKI, raw]), format: "der", type: "spki" }), Buffer.from(sig.trim(), "base64"));
}

export async function updateRegistry({ config, dir, transport = httpTransport }) {
  const { url, publicKey } = config.registry ?? {};
  if (!url || !publicKey) throw bad('to get updates, set registry.url and registry.publicKey in need.json');
  const get = async (u) => {
    const r = await transport({ method: "GET", url: u, headers: {}, timeoutMs: 30_000, maxBytes: 20_000_000 });
    if (r.status !== 200) throw new NeedError("provider_error", `${u} answered ${r.status}`);
    return r.text;
  };
  const [text, sig] = [await get(url), await get(`${url}.sig`)];
  if (!checkSignature(Buffer.from(text), sig, publicKey)) throw new NeedError("bad_signature", "the update was refused, because its signature is not from the key in need.json");
  const next = JSON.parse(text);
  const current = loadRegistry({ config: { registry: { publicKey } }, dir });
  if (next.format !== 1) throw bad("this update needs a newer version of Need");
  if (next.serial < current.serial) throw new NeedError("bad_signature", `the update was refused, because it is older (${next.serial}) than what is installed (${current.serial})`);
  if (next.serial === current.serial) return { changed: false, serial: current.serial };
  const problems = lintBundle(next);
  if (problems.length) throw bad(`the update has problems: ${problems.slice(0, 3).join("; ")}`);
  const out = join(dir, ".need");
  mkdirSync(out, { recursive: true });
  for (const [name, data] of [["registry.json.sig", sig], ["registry.json", text]]) { writeFileSync(join(out, `${name}.tmp`), data); renameSync(join(out, `${name}.tmp`), join(out, name)); }
  return { changed: true, serial: next.serial, before: current.serial };
}

#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { basename, join } from "node:path";
import { createNeed, loadConfig, loadRegistry, updateRegistry, newKeys, signBytes, readJson } from "../src/node.js";
import { lintProvider, testProvider } from "../src/lint.js";
import { NeedError } from "../src/errors.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const HELP = `need ${version} - ask for a result, not an API

Use it
  need demo                          Watch a failover on this computer. No account needed
  need init [need ...]               Create need.json
  need list                          Show every need and its providers
  need show <need>                   Show the inputs and outputs of a need
  need doctor                        Check need.json and show what is missing
  need plan <need> key=value ...     Show the request, but send nothing
  need call <need> key=value ...     Do it. Add --provider <id> to pick one
  need mcp [--allow-money]           Offer your needs to AI agents as an MCP server

Add a provider
  need check <file.json> ...         Lint a provider file and run its tests

Registry
  need update                        Get a signed registry update
  need keygen <file>                 Make a signing key
  need sign <bundle> <key file>      Sign a registry bundle

For long or typed values use --json '{"amount": 500}'. Add --verbose to see each attempt.`;

const out = (s = "") => process.stdout.write(`${s}\n`);
process.stdout.on("error", (e) => { if (e.code === "EPIPE") process.exit(0); throw e; }); // for example: need list | head
const usage = (m) => new NeedError("usage", m);

function parseArgs(argv) {
  const flags = {}, rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { rest.push(...argv.slice(i + 1)); break; }
    if (!a.startsWith("--")) { rest.push(a); continue; }
    const name = a.slice(2);
    if (["verbose", "allow-money", "help", "version", "force"].includes(name)) flags[name] = true;
    else if (["json", "provider"].includes(name)) { if (argv[i + 1] === undefined) throw usage(`${a} needs a value`); flags[name] = argv[++i]; }
    else throw usage(`unknown option ${a}`);
  }
  return { flags, rest };
}

/** Read key=value pairs, using the need's own types. */
function readInput(def, pairs, json) {
  let input = {};
  if (json) { try { input = JSON.parse(json); } catch (e) { throw usage(`--json is not valid JSON: ${e.message}`); } }
  for (const p of pairs) {
    const i = p.indexOf("=");
    if (i < 1) throw usage(`"${p}" must look like key=value`);
    const [k, raw] = [p.slice(0, i), p.slice(i + 1)];
    const type = def?.input.properties[k]?.type;
    if (type === "integer" || type === "number") input[k] = raw.trim() !== "" && Number.isFinite(Number(raw)) ? Number(raw) : raw;
    else if (type === "array") input[k] = [].concat(input[k] ?? [], raw);
    else input[k] = raw;
  }
  return input;
}

const commands = {
  async demo() { const { runDemo } = await import("../src/demo.js"); await runDemo({ registry: loadRegistry() }); },
  async list() {
    const reg = loadRegistry(loadConfig());
    const w = Math.max(...Object.keys(reg.needs).map((n) => n.length));
    for (const [id, d] of Object.entries(reg.needs)) out(`${id.padEnd(w)}  ${d.title}\n${" ".repeat(w)}  ${Object.entries(reg.providers).filter(([, p]) => p.implements[id]).map(([k]) => k).join(", ")}`);
  },
  async show({ rest: [id] }) {
    const reg = loadRegistry(loadConfig()); const d = reg.needs[id];
    if (!d) throw usage(id ? `there is no need called "${id}". Run: need list` : "usage: need show <need>");
    out(`${id} - ${d.title}\nEffect: ${{ read: "reads only", write: "does something once", money: "moves money, so it never changes provider by itself" }[d.effect]}`);
    for (const part of ["input", "output"]) {
      out(`\n${part === "input" ? "Input" : "Output"}`);
      for (const [k, s] of Object.entries(d[part].properties)) out(`  ${k.padEnd(18)}${[].concat(s.type).join("/").padEnd(9)}${d[part].required?.includes(k) ? "required  " : "          "}${s.description ?? ""}`);
    }
    if (d.input.anyOf) out(`  Needs ${d.input.anyOf.map((o) => o.required.join(" and ")).join(" or ")}`);
    out("\nProviders");
    for (const [k, p] of Object.entries(reg.providers)) if (p.implements[id]) out(`  ${k.padEnd(18)}${[...Object.entries(p.secrets ?? {}).filter(([, s]) => !s.optional).map(([s]) => s), ...Object.entries(p.settings ?? {}).filter(([, s]) => s.required).map(([s]) => `setting ${s}`)].join(", ") || "no key needed"}`);
  },
  async init({ rest, flags }) {
    if (existsSync("need.json") && !flags.force) throw usage("need.json already exists. Add --force to replace it");
    const reg = loadRegistry();
    for (const id of rest) if (!reg.needs[id]) throw usage(`there is no need called "${id}". Run: need list`);
    const use = Object.fromEntries((rest.length ? rest : ["currency.rate", "weather.now"]).map((id) => {
      const all = Object.entries(reg.providers).filter(([, p]) => p.implements[id]).map(([k]) => k);
      return [id, reg.needs[id].effect === "money" ? all[0] : all.slice(0, 2)];
    }));
    writeFileSync("need.json", `${JSON.stringify({ use }, null, 2)}\n`);
    out(`Created need.json for ${Object.keys(use).join(", ")}.\nEdit the provider names if you like, put keys in .env, then run: need doctor`);
  },
  async doctor() {
    const { path } = loadConfig();
    const n = createNeed();
    out(path ? `Using ${path}` : "There is no need.json here, so Need picks providers that are ready");
    let bad = 0;
    for (const id of path ? Object.keys(n.config.use ?? {}) : Object.keys(n.registry.needs)) {
      const all = await n.status(id);
      const chosen = n.config.use?.[id] ? [].concat(n.config.use[id]) : all.filter((p) => p.ready).map((p) => p.provider);
      const ready = chosen.filter((c) => all.find((p) => p.provider === c)?.ready);
      if (path && !ready.length) bad++;
      out(`${ready.length ? "ok     " : "missing"} ${id}`);
      for (const c of chosen) { const s = all.find((p) => p.provider === c); if (s && !s.ready) out(`          ${c}: set ${s.missing.join(" and ")}`); else out(`          ${c}: ready`); }
    }
    if (bad) { out(`\n${bad} need(s) cannot run yet.`); process.exitCode = 1; }
  },
  async plan({ rest: [id, ...pairs], flags }) {
    if (!id) throw usage("usage: need plan <need> key=value ...");
    const n = createNeed();
    for (const p of await n.plan(id, readInput(n.registry.needs[id], pairs, flags.json), { provider: flags.provider })) {
      if (!p.ready) { out(`${p.provider}: not ready. ${p.problem}\n`); continue; }
      const r = p.request;
      out(`${p.provider}: ${r.kind === "http" ? `${r.method} ${r.url}` : r.command.join(" ")}`);
      for (const [k, v] of Object.entries(r.headers ?? {})) out(`  ${k}: ${v}`);
      const b = r.body ?? r.stdin ?? (r.args && JSON.stringify(r.args));
      if (b) out(`\n  ${b}`);
      out();
    }
    out("Nothing was sent.");
  },
  async call({ rest: [id, ...pairs], flags }) {
    if (!id) throw usage("usage: need call <need> key=value ...");
    const n = createNeed({ onEvent: flags.verbose ? (e) => process.stderr.write(`${e.provider}: ${e.code}${e.status ? ` (${e.status})` : ""} ${e.durationMs} ms\n`) : undefined });
    const r = await n.call(id, readInput(n.registry.needs[id], pairs, flags.json), { provider: flags.provider });
    out(JSON.stringify(r.output, null, 2));
  },
  async check({ rest }) {
    if (!rest.length) throw usage("usage: need check <file.json> ...");
    const reg = loadRegistry();
    let count = 0, bad = 0;
    for (const f of rest) {
      const id = basename(f, ".json"); const { $schema, ...p } = readJson(f);
      let problems = lintProvider(id, p, reg.needs, reg.schemas.provider);
      if (!problems.length) { reg.providers[id] = p; for (const r of await testProvider(id, reg)) { count++; problems.push(...r.problems.map((x) => `${r.need} test ${r.test}: ${x}`)); } }
      for (const x of problems) out(`${f}: ${x}`);
      if (problems.length) bad++;
    }
    out(bad ? `${bad} of ${rest.length} file(s) have problems` : `${rest.length} file(s) are correct, and ${count} test(s) passed`);
    if (bad) process.exitCode = 1;
  },
  async update() { const r = await updateRegistry(loadConfig()); out(r.changed ? `Updated the registry from ${r.before} to ${r.serial}` : `The registry is up to date (${r.serial})`); },
  async keygen({ rest: [file] }) {
    if (!file) throw usage("usage: need keygen <file>");
    if (existsSync(file)) throw usage(`${file} already exists`);
    const k = newKeys(); writeFileSync(file, k.privateKey, { mode: 0o600 }); try { chmodSync(file, 0o600); } catch { /* Windows */ }
    out(`Saved the private key in ${file}. Keep it secret, and never commit it.\nPublic key for need.json: ${k.publicKey}`);
  },
  async sign({ rest: [bundle, key] }) {
    if (!bundle || !key) throw usage("usage: need sign <bundle> <key file>");
    writeFileSync(`${bundle}.sig`, `${signBytes(readFileSync(bundle), readFileSync(key, "utf8"))}\n`); out(`Wrote ${bundle}.sig`);
  },
  async mcp({ flags }) { const { serveMcp } = await import("../src/mcp-server.js"); await serveMcp(createNeed(), { version, allowMoney: flags["allow-money"] }); },
};

try {
  const [name, ...argv] = process.argv.slice(2);
  const args = parseArgs(argv);
  if (!name || name === "help" || name === "--help" || name === "-h" || args.flags.help) out(HELP);
  else if (name === "--version" || name === "version") out(version);
  else if (!Object.prototype.hasOwnProperty.call(commands, name)) throw usage(`unknown command "${name}". Run: need help`);
  else await commands[name](args);
} catch (e) {
  if (!(e instanceof NeedError)) throw e;
  process.stderr.write(`need: ${e.message}\n`);
  if (e.outcome === "unknown") process.stderr.write("The result is unclear. Do not repeat this before you check.\n");
  process.exitCode = e.code === "usage" ? 2 : 1;
}

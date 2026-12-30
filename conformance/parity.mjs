// Both languages must build the same request, byte for byte, even for awkward inputs.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { Need } from "../packages/js/src/core.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const registry = JSON.parse(readFileSync(join(root, "packages/js/registry.json"), "utf8"));
const texts = ["plain", "नमस्ते 👋 “quotes”", "a&b=c?d#e/f\\g+h~i*j'(k)!", "line\nbreak\ttab\r\n", "{{secret.X}} {{input.to}}", "../..", ".", "%2e%2e%2f", "<script>\u2028\u0000\u007f", " lead and trail ", "\"Asha R\" <a.r+x@ex.com>"];
const nums = [0, 1, -0.5, 17.38, 1e-7, 0.000012, 89.999999999, -179.1];
const cases = [];
let seed = 7;
const pick = (l) => l[(seed = (seed * 1103515245 + 12345) & 0x7fffffff) % l.length];
for (const [id, p] of Object.entries(registry.providers)) for (const [need, how] of Object.entries(p.implements)) for (let i = 0; i < 40; i++) {
  const input = { ...how.tests[0].input };
  for (const [k, s] of Object.entries(registry.needs[need].input.properties)) {
    if (how.ignores?.includes(k)) continue;
    const optional = !registry.needs[need].input.required?.includes(k);
    if (optional && pick([0, 1, 1])) { delete input[k]; if (pick([0, 1])) continue; }
    if (s.pattern || s.type === "integer") continue;
    if (s.type === "string") input[k] = pick(texts); else if (s.type === "number") input[k] = pick(nums); else if (s.type === "array") input[k] = [pick(texts), pick(texts)];
  }
  cases.push({ need, input, provider: id, config: { providers: { [id]: { settings: how.tests[0].settings ?? {} } } }, secrets: { ...Object.fromEntries(Object.keys(p.secrets ?? {}).map((s) => [s, `S-${s}_x:1`])), ...how.tests[0].secrets } });
}
const js = [];
for (const c of cases) {
  try { js.push((await new Need({ registry, config: c.config, secret: (s) => c.secrets[s] }).plan(c.need, c.input, { provider: c.provider }))[0]); } catch (e) { js.push({ error: e.code, message: e.message }); }
}
const py = spawnSync(process.env.PYTHON ?? "python3", ["-c", `
import json, sys
sys.path.insert(0, ${JSON.stringify(join(root, "packages/python/src"))})
from needkit import Need, NeedError
sys.stdin.reconfigure(encoding="utf-8"); sys.stdout.reconfigure(encoding="utf-8")
reg = json.load(open(${JSON.stringify(join(root, "packages/js/registry.json"))}, encoding="utf-8"))
out = []
for c in json.load(sys.stdin):
    try: out.append(Need(registry=reg, config=c["config"], secret=c["secrets"].get).plan(c["need"], c["input"], provider=c["provider"])[0])
    except NeedError as e: out.append({"error": e.code, "message": str(e)})
json.dump(out, sys.stdout)`], { input: JSON.stringify(cases), maxBuffer: 1e9, encoding: "utf8" });
if (py.status !== 0) { console.error(py.stderr); process.exit(1); }
const other = JSON.parse(py.stdout);
const key = (v) => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
let bad = 0;
js.forEach((v, i) => { if (key(v) !== key(other[i]) && bad++ < 8) console.error(`${cases[i].provider} ${cases[i].need} ${JSON.stringify(cases[i].input)}\n  js: ${key(v)}\n  py: ${key(other[i])}`); });
console.log(`${cases.length} requests compared, ${js.filter((x) => x.ready).length} sendable, ${bad} different`);
process.exit(bad ? 1 : 0);

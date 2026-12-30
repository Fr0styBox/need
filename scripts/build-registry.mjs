// Checks the registry, then writes one bundle into both packages.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { bundleFolder, lintBundle } from "../packages/js/src/node.js";
import { testProvider } from "../packages/js/src/lint.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const serial = Number(process.env.NEED_REGISTRY_SERIAL ?? 1);
const bundle = bundleFolder(join(root, "registry"), serial);
const problems = lintBundle(bundle);
let tests = 0;
if (!problems.length) for (const id of Object.keys(bundle.providers)) for (const r of await testProvider(id, bundle)) { tests++; for (const p of r.problems) problems.push(`${id} ${r.need} test ${r.test}: ${p}`); }
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
const text = `${JSON.stringify(bundle)}\n`;
for (const f of process.argv[2] ? [process.argv[2]] : ["packages/js/registry.json", "packages/python/src/needkit/registry.json"]) writeFileSync(join(root, f), text);
console.log(`${Object.keys(bundle.needs).length} needs, ${Object.keys(bundle.providers).length} providers, ${tests} provider tests passed`);

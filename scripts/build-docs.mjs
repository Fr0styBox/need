// Updates the provider table in the README, the editor types, and the files each package ships.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { bundleFolder } from "../packages/js/src/node.js";
import "./build-types.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const { needs, providers } = bundleFolder(join(root, "registry"));
const mark = (p) => (p.checked?.live ? " ✓ live" : p.checked?.docs ? " ✓" : "");
const rows = Object.entries(needs).map(([id, d]) => `| \`${id}\` | ${d.title} | ${Object.values(providers).filter((p) => p.implements[id]).map((p) => p.name + mark(p)).join(", ")} |`);
const table = `| Need | | Providers |\n|---|---|---|\n${rows.join("\n")}\n\n✓ = docs checked`;
const file = join(root, "README.md");
writeFileSync(file, readFileSync(file, "utf8").replace(/(<!-- registry:start -->)[\s\S]*(<!-- registry:end -->)/, `$1\n${table}\n$2`));
for (const p of ["js", "python"]) for (const f of ["README.md", "LICENSE"]) copyFileSync(join(root, f), join(root, "packages", p, f));
// The website runs the real engine, so it gets the same files.
for (const f of ["core", "errors", "template", "schema", "http"]) copyFileSync(join(root, `packages/js/src/${f}.js`), join(root, `site/need/${f}.js`));
copyFileSync(join(root, "packages/js/registry.json"), join(root, "site/need/registry.json"));

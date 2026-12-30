import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Need } from "../src/core.js";
import { NeedError, TransportError } from "../src/errors.js";
import { testProvider } from "../src/lint.js";
import { bundleFolder, lintBundle } from "../src/node.js";
import { fileURLToPath } from "node:url";

const suite = JSON.parse(readFileSync(new URL("../../../conformance/policy.json", import.meta.url), "utf8"));
for (const c of suite.cases) {
  test(`policy: ${c.name}`, async () => {
    const seen = [], waits = [], script = [...c.script];
    const http = async (req) => {
      seen.push(req);
      const r = script.shift();
      assert.ok(r, "sent more requests than expected");
      if (r.transport) throw new TransportError(r.transport.kind, "x", r.transport.sent);
      return { status: r.status, headers: r.headers ?? {}, text: JSON.stringify(r.json) };
    };
    const secrets = c.secrets ?? suite.secrets;
    let result, error;
    try {
      const n = new Need({ registry: suite.registry, config: c.config, secret: (s) => secrets[s], transports: { http }, wait: async (ms) => waits.push(ms / 1000) });
      result = await n.call(c.need, c.input, c.idempotencyKey ? { idempotencyKey: c.idempotencyKey } : {});
    } catch (e) { if (!(e instanceof NeedError)) throw e; error = e; }
    const x = c.expect;
    assert.deepEqual(seen.map((r) => new URL(r.url).hostname.split(".")[0]), x.hosts);
    if (x.error) {
      assert.ok(error, "expected an error");
      assert.deepEqual([error.code, error.outcome], [x.error.code, x.error.outcome]);
      if (x.error.lacks) assert.ok(!JSON.stringify(error).includes(x.error.lacks));
    } else {
      if (error) throw error;
      assert.equal(result.provider, x.provider); assert.deepEqual(result.output, x.output);
    }
    if (x.to) assert.deepEqual(seen.map((r) => JSON.parse(r.body).to), x.to);
    if (x.waits) assert.deepEqual(waits, x.waits);
    const keys = seen.map((r) => r.headers["idempotency-key"]);
    if (x.sameKey) { assert.ok(keys[0]); assert.equal(new Set(keys).size, 1); }
    if (x.key) assert.equal(keys[0], x.key);
  });
}

const registry = bundleFolder(fileURLToPath(new URL("../../../registry", import.meta.url)));
test("the registry has no lint problems", () => assert.deepEqual(lintBundle(registry), []));
for (const id of Object.keys(registry.providers)) {
  test(`provider: ${id}`, async () => { for (const r of await testProvider(id, registry)) assert.deepEqual(r.problems, [], `${r.need} test ${r.test}`); });
}

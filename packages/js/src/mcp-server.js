/** An MCP server over stdio that offers your configured needs as tools. Speaks 2026-07-28 and the older handshake versions. */
import { createInterface } from "node:readline";
import { NeedError } from "./errors.js";

const MODERN = "2026-07-28";
const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const META = "io.modelcontextprotocol/";
const has = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);

export async function mcpTools(n, { allowMoney = false } = {}) {
  const tools = new Map();
  for (const [name, def] of Object.entries(n.registry.needs).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (def.effect === "money" && !allowMoney) continue;
    // Offer only what works here, so the model has a short list to choose from.
    if (!has(n.config.use, name)) {
      const ready = (await n.status(name)).filter((p) => p.ready);
      if (def.effect === "read" ? !ready.length : ready.filter((p) => !p.keyless).length !== 1) continue;
    }
    const properties = {};
    for (const [k, s] of Object.entries(def.input.properties)) {
      const { "x-alias": alias, "x-coerce": _, ...rest } = s;
      const names = Object.keys(n.config.aliases?.[alias] ?? {});
      if (names.length) rest.description = `${rest.description.replace(/, or a name from aliases\.\w+( in need\.json)?/, "")}. Known names: ${names.join(", ")}`;
      properties[k] = rest;
    }
    const filled = n.config.defaults?.[name] ?? {};
    const either = def.input.anyOf?.map((o) => o.required.join(" and ")).join(" or ");
    tools.set(name.replaceAll(".", "_"), { need: name, tool: {
      name: name.replaceAll(".", "_"), title: def.title, description: `${def.title}.${either ? ` Give ${either}.` : ""}`,
      inputSchema: { type: "object", properties, required: (def.input.required ?? []).filter((r) => !has(filled, r)), additionalProperties: false },
      outputSchema: def.output,
      annotations: { readOnlyHint: def.effect === "read", destructiveHint: def.effect === "money", idempotentHint: def.effect === "read", openWorldHint: true },
    } });
  }
  return tools;
}

export async function handleMessage(state, msg) {
  const { n, tools, version } = state;
  const id = msg?.id;
  if (msg?.jsonrpc !== "2.0" || typeof msg.method !== "string") return id === undefined ? null : { jsonrpc: "2.0", id: id ?? null, error: { code: -32600, message: "Invalid request" } };
  if (id === undefined) return null; // a notification
  const params = msg.params ?? {};
  const asked = params._meta?.[`${META}protocolVersion`];
  const modern = asked !== undefined;
  const info = { name: "need", version };
  const ok = (result) => ({ jsonrpc: "2.0", id, result: modern ? { resultType: "complete", ...result, _meta: { [`${META}serverInfo`]: info } } : result });
  const err = (code, message, data) => ({ jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } });
  const instructions = "Each tool gets one job done and picks the service by itself. If a tool says the result is unclear, do not call it again: ask the user to check first.";

  if (msg.method === "initialize") {
    state.legacy = LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0];
    return ok({ protocolVersion: state.legacy, capabilities: { tools: {} }, serverInfo: info, instructions });
  }
  if (modern && asked !== MODERN) return err(-32022, "Unsupported protocol version", { supported: [MODERN, ...LEGACY], requested: asked });
  if (!modern && !state.legacy) return err(-32602, `The request needs _meta["${META}protocolVersion"], or start with initialize`);

  switch (msg.method) {
    case "server/discover": return ok({ supportedVersions: [MODERN], capabilities: { tools: {} }, instructions, ttlMs: 3_600_000, cacheScope: "private" });
    case "ping": return modern ? err(-32601, "Method not found") : ok({});
    case "tools/list": return ok({ tools: [...tools.values()].map((t) => t.tool), ...(modern ? { ttlMs: 300_000, cacheScope: "private" } : {}) });
    case "tools/call": {
      const t = tools.get(params.name);
      if (!t) return err(-32602, `Unknown tool: ${params.name}`);
      try {
        const r = await n.call(t.need, params.arguments ?? {});
        return ok({ content: [{ type: "text", text: JSON.stringify(r.output) }], structuredContent: r.output, isError: false });
      } catch (e) {
        if (!(e instanceof NeedError)) { process.stderr.write(`need: ${e?.stack ?? e}\n`); return ok({ content: [{ type: "text", text: "Need had an internal error." }], isError: true }); }
        const advice = e.outcome === "not_done" ? "Nothing was done." : "This may already have been done. Do not call this tool again before someone checks.";
        return ok({ content: [{ type: "text", text: `${e.message}. ${advice}` }], isError: true });
      }
    }
    default: return err(-32601, "Method not found");
  }
}

export async function serveMcp(n, { version, allowMoney, input = process.stdin, output = process.stdout } = {}) {
  const state = { n, version, tools: await mcpTools(n, { allowMoney }) };
  const pending = new Set();
  const send = (m) => { if (m) output.write(`${JSON.stringify(m)}\n`); };
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); continue; }
    const job = handleMessage(state, msg).then(send).finally(() => pending.delete(job));
    pending.add(job);
  }
  await Promise.all(pending);
}

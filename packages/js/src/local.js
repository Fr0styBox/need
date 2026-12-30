/** Local transports: run a command, or call a tool on an MCP server over stdio. Both need explicit permission. */
import { spawn } from "node:child_process";
import { TransportError } from "./errors.js";

const MODERN = "2026-07-28";
const LEGACY = "2025-11-25";

function start(command, timeoutMs) {
  const child = spawn(command[0], command.slice(1), { stdio: ["pipe", "pipe", "pipe"], shell: false, windowsHide: true });
  child.stdin.on("error", () => {}); // the child may exit before reading all input
  child.stderr.resume();
  let timer;
  const failed = new Promise((_, reject) => {
    child.once("error", (e) => reject(new TransportError("network", `could not start "${command[0]}" (${e.code})`, false)));
    timer = setTimeout(() => reject(new TransportError("timeout", `"${command[0]}" did not finish within ${timeoutMs} ms`, true)), timeoutMs);
  });
  failed.catch(() => {});
  return { child, failed, stop() { clearTimeout(timer); child.stdin.end(); if (child.exitCode === null) child.kill(); } };
}

export async function execTransport({ command, stdin, timeoutMs, maxBytes }) {
  const p = start(command, timeoutMs);
  const run = new Promise((resolve, reject) => {
    const out = [];
    let size = 0;
    p.child.stdout.on("data", (d) => {
      size += d.length;
      if (size > maxBytes) reject(new TransportError("too_large", `the output is larger than ${maxBytes} bytes`, true));
      else out.push(d);
    });
    p.child.once("close", (code) => resolve({ status: code ?? -1, headers: {}, text: Buffer.concat(out).toString("utf8") }));
    p.child.stdin.end(stdin ?? "");
  });
  try { return await Promise.race([run, p.failed]); } finally { p.stop(); }
}

export async function mcpTransport({ command, tool, args, timeoutMs, maxBytes }) {
  const p = start(command, timeoutMs);
  const waiting = new Map();
  let nextId = 1, buffer = "", size = 0;
  const closed = new Promise((_, reject) => p.child.once("close", () => reject(new TransportError("network", "the MCP server stopped before it replied", true))));
  closed.catch(() => {});
  const overflow = new Promise((_, reject) => {
    p.child.stdout.setEncoding("utf8");
    p.child.stdout.on("data", (d) => {
      size += Buffer.byteLength(d);
      if (size > maxBytes) return reject(new TransportError("too_large", `the reply is larger than ${maxBytes} bytes`, true));
      buffer += d;
      let i;
      while ((i = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if (waiting.has(msg?.id) && ("result" in msg || "error" in msg)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
      }
    });
  });
  overflow.catch(() => {});
  const write = (m) => p.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
  const request = (method, params) => {
    const id = nextId++;
    const reply = new Promise((resolve) => waiting.set(id, resolve));
    write({ id, method, params });
    return Promise.race([reply, p.failed, closed, overflow]);
  };
  const clientInfo = { name: "need", version: "1.0.0" };
  const meta = { "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/clientInfo": clientInfo };
  const before = async (fn) => { // nothing has been asked of the tool yet
    try { return await fn(); } catch (e) { if (e instanceof TransportError) e.sent = false; throw e; }
  };
  try {
    const modern = await before(async () => {
      // Older servers may ignore an unknown method, so do not wait for them for long.
      let t;
      const quiet = new Promise((r) => { t = setTimeout(() => r(null), Math.min(3000, timeoutMs / 3)); });
      const probe = await Promise.race([request("server/discover", { _meta: meta }), quiet]);
      clearTimeout(t);
      if (probe?.result?.supportedVersions?.includes(MODERN)) return true;
      if (probe?.error?.code === -32022) throw new TransportError("network", "the MCP server supports no protocol version that Need speaks", false);
      const init = await request("initialize", { protocolVersion: LEGACY, capabilities: {}, clientInfo });
      if (init.error) throw new TransportError("network", `the MCP server refused to start: ${init.error.message}`, false);
      write({ method: "notifications/initialized" });
      return false;
    });
    const reply = await request("tools/call", { name: tool, arguments: args ?? {}, ...(modern ? { _meta: meta } : {}) });
    if (reply.error) return { status: 400, headers: {}, body: { error: reply.error.message } };
    const r = reply.result ?? {};
    const text = (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
    if (r.resultType === "input_required") return { status: 400, headers: {}, body: { error: "the tool asked for more input, which Need cannot give" } };
    return { status: r.isError ? 500 : 200, headers: {}, body: { text, data: r.structuredContent, ...(r.isError ? { error: text } : {}) } };
  } finally { p.stop(); }
}

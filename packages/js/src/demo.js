/** `need demo`: a live failover on this computer. Uses three small local servers and no account. */
import { createServer } from "node:http";
import { Need } from "./core.js";
import { NeedError } from "./errors.js";

const listen = (handler) => new Promise((resolve) => {
  const s = createServer((req, res) => { let b = ""; req.on("data", (d) => { b += d; }).on("end", () => handler(req, res, b)); });
  s.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${s.address().port}`, stop: () => new Promise((r) => { s.closeAllConnections(); s.close(r); }) }));
});

export async function runDemo({ registry, print = console.log, pause = 700 }) {
  const wait = () => new Promise((r) => setTimeout(r, pause));
  const inbox = [];
  const chat = (name) => listen((_, res, body) => { inbox.push({ name, text: JSON.parse(body).text }); res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ id: `${name}-${inbox.length}` })); });
  const [one, two] = [await chat("chat-one"), await chat("chat-two")];
  let charges = 0;
  const bank = await listen((req) => { charges++; req.socket.destroy(); }); // takes the order, then the line goes dead

  const send = { "message.send": { ignores: [], request: { url: "{{settings.baseUrl}}/send", json: { to: "{{input.to}}", text: "{{input.text}}" } }, output: { id: "{{body.id}}" }, tests: [] } };
  const setting = { baseUrl: { description: "Local demo server", url: true, required: true } };
  const reg = { ...registry, providers: {
    "chat-one": { name: "Chat One", settings: setting, implements: send }, "chat-two": { name: "Chat Two", settings: setting, implements: send },
    bank: { name: "Bank", settings: setting, implements: { "payment.link": { request: { url: "{{settings.baseUrl}}/pay", json: { amount: "{{input.amount}}" } }, output: { id: "{{body.id}}", url: "{{body.url}}" }, tests: [] } } },
  } };
  const n = new Need({ registry: reg, config: {
    use: { "message.send": ["chat-one", "chat-two"], "payment.link": "bank" }, policy: { retries: 0 },
    providers: { "chat-one": { settings: { baseUrl: one.url } }, "chat-two": { settings: { baseUrl: two.url } }, bank: { settings: { baseUrl: bank.url } } },
  } });
  const say = async (text) => { const r = await n.call("message.send", { to: "Ravi", text }); print(`  delivered by ${r.provider} in ${r.durationMs} ms   (${r.attempts.map((a) => `${a.provider}: ${a.code}`).join(" → ")})`); };
  try {
    print('\n1. need("message.send", { to: "Ravi", text: "Order ready" })'); await wait();
    await say("Order ready"); await wait();
    print("\n2. Chat One goes down. The same line of code runs again."); await one.stop(); await wait();
    await say("Order shipped"); await wait();
    print("\n3. A payment is sent, and the connection drops before the answer."); await wait();
    try { await n.need("payment.link", { amount: 50000, currency: "INR", description: "Order 12" }); } catch (e) {
      if (!(e instanceof NeedError)) throw e;
      print(`  stopped: outcome is "${e.outcome}". Orders sent to the bank: ${charges}. Need does not guess, so nobody pays twice.`);
    }
    print("\nThe demo used only local servers. Next: need init\n");
    return { inbox, charges };
  } finally { await Promise.all([one, two, bank].map((s) => s.stop())); }
}

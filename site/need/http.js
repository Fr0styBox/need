import { TransportError } from "./errors.js";

/** Failures that happen before any byte of the request leaves this machine. */
const NOT_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT",
  "CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID", "BAD_PORT"]);

function codeOf(err) {
  for (let e = err; e; e = e.cause) {
    if (e.message === "bad port") return "BAD_PORT"; // fetch refuses some ports by itself
    if (e.code) return e.code;
    if (e.errors?.length) return codeOf(e.errors[0]); // happy-eyeballs AggregateError
  }
  return "";
}

export async function httpTransport({ method, url, headers, body, timeoutMs, maxBytes }) {
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
  try {
    const res = await fetch(url, { method, headers, body, redirect: "manual", signal: ctl.signal });
    const chunks = [];
    let size = 0;
    if (res.body) {
      for await (const chunk of res.body) {
        size += chunk.byteLength;
        if (size > maxBytes) throw new TransportError("too_large", `the reply is larger than ${maxBytes} bytes`, true);
        chunks.push(chunk);
      }
    }
    const buf = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) { buf.set(c, at); at += c.byteLength; }
    return { status: res.status, headers: Object.fromEntries(res.headers), text: new TextDecoder().decode(buf) };
  } catch (err) {
    if (err instanceof TransportError) throw err;
    if (timedOut) throw new TransportError("timeout", `no full reply within ${timeoutMs} ms`, true);
    const code = codeOf(err);
    throw new TransportError("network", `could not reach the provider${code ? ` (${code})` : ""}`, !NOT_SENT.has(code));
  } finally {
    clearTimeout(timer);
  }
}

from __future__ import annotations

import http.client
import json
import queue
import socket
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.request
from typing import Any

from .errors import TransportError


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None  # following a redirect could hand a key to another host


_opener = urllib.request.build_opener(_NoRedirect)


def http_transport(*, method: str, url: str, headers: dict[str, str], timeout: float, max_bytes: int, body: str | None = None) -> dict[str, Any]:
    end = time.monotonic() + timeout
    late = TransportError("timeout", f"no full reply within {round(timeout * 1000)} ms", True)
    req = urllib.request.Request(url, data=None if body is None else body.encode(), headers=headers, method=method)
    try:
        try:
            res: Any = _opener.open(req, timeout=timeout)
        except urllib.error.HTTPError as e:
            res = e  # an error status is still an answer
        with res:
            chunks, size = [], 0
            while chunk := res.read1(65536):
                size += len(chunk)
                if size > max_bytes:
                    raise TransportError("too_large", f"the reply is larger than {max_bytes} bytes", True)
                if time.monotonic() > end:
                    raise late
                chunks.append(chunk)
            return {"status": res.status, "headers": dict(res.headers.items()), "text": b"".join(chunks).decode("utf-8", "replace")}
    except urllib.error.URLError as e:
        reason = e.reason
        if isinstance(reason, (socket.timeout, TimeoutError)):
            raise late from e
        # These happen while connecting, before any byte of the request leaves this machine.
        not_sent = isinstance(reason, (ConnectionRefusedError, socket.gaierror, ssl.SSLCertVerificationError))
        raise TransportError("network", f"could not reach the provider ({type(reason).__name__})", not not_sent) from e
    except TimeoutError as e:
        raise late from e
    except (OSError, http.client.HTTPException) as e:
        raise TransportError("network", f"could not reach the provider ({type(e).__name__})", True) from e


def _start(command: list[str]) -> subprocess.Popen[bytes]:
    try:
        return subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    except OSError as e:
        raise TransportError("network", f'could not start "{command[0]}" ({type(e).__name__})', False) from e


def exec_transport(*, command: list[str], timeout: float, max_bytes: int, stdin: str | None = None) -> dict[str, Any]:
    p = _start(command)
    try:
        out, _ = p.communicate((stdin or "").encode(), timeout=timeout)
    except subprocess.TimeoutExpired as e:
        p.kill()
        p.communicate()
        raise TransportError("timeout", f'"{command[0]}" did not finish within {round(timeout * 1000)} ms', True) from e
    if len(out) > max_bytes:
        raise TransportError("too_large", f"the output is larger than {max_bytes} bytes", True)
    return {"status": p.returncode, "headers": {}, "text": out.decode("utf-8", "replace")}


MODERN, LEGACY = "2026-07-28", "2025-11-25"
_INFO = {"name": "need", "version": "1.0.0"}
_META = {"io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/clientInfo": _INFO}


def mcp_transport(*, command: list[str], tool: str, args: dict[str, Any], timeout: float, max_bytes: int) -> dict[str, Any]:
    p = _start(command)
    end = time.monotonic() + timeout
    lines: queue.Queue[bytes | None] = queue.Queue()

    def pump() -> None:
        assert p.stdout
        size = 0
        for line in p.stdout:
            size += len(line)
            if size > max_bytes:
                break
            lines.put(line)
        lines.put(None)

    threading.Thread(target=pump, daemon=True).start()
    last = 0

    def write(msg: dict[str, Any]) -> None:
        assert p.stdin
        try:
            p.stdin.write(json.dumps({"jsonrpc": "2.0", **msg}).encode() + b"\n")
            p.stdin.flush()
        except OSError:
            pass  # the reader reports that the server stopped

    def request(method: str, params: dict[str, Any], sent: bool, until: float) -> Any:
        nonlocal last
        last += 1
        write({"id": last, "method": method, "params": params})
        while True:
            try:
                line = lines.get(timeout=max(0.0, until - time.monotonic()))
            except queue.Empty:
                raise TransportError("timeout", f'"{command[0]}" did not finish within {round(timeout * 1000)} ms', sent) from None
            if line is None:
                raise TransportError("network", "the MCP server stopped before it replied", sent)
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            if isinstance(msg, dict) and msg.get("id") == last and ("result" in msg or "error" in msg):
                return msg

    try:
        try:  # older servers may ignore an unknown method, so do not wait for them for long
            probe = request("server/discover", {"_meta": _META}, False, min(end, time.monotonic() + min(3.0, timeout / 3)))
        except TransportError as e:
            if e.kind != "timeout":
                raise
            probe = {}
        modern = MODERN in ((probe.get("result") or {}).get("supportedVersions") or [])
        if not modern:
            if (probe.get("error") or {}).get("code") == -32022:
                raise TransportError("network", "the MCP server supports no protocol version that Need speaks", False)
            init = request("initialize", {"protocolVersion": LEGACY, "capabilities": {}, "clientInfo": _INFO}, False, end)
            if "error" in init:
                raise TransportError("network", f"the MCP server refused to start: {init['error'].get('message')}", False)
            write({"method": "notifications/initialized"})
        reply = request("tools/call", {"name": tool, "arguments": args, **({"_meta": _META} if modern else {})}, True, end)
        if "error" in reply:
            return {"status": 400, "headers": {}, "body": {"error": reply["error"].get("message")}}
        r = reply.get("result") or {}
        if r.get("resultType") == "input_required":
            return {"status": 400, "headers": {}, "body": {"error": "the tool asked for more input, which Need cannot give"}}
        text = "\n".join(c["text"] for c in r.get("content") or [] if c.get("type") == "text")
        body = {"text": text, "data": r.get("structuredContent")}
        if r.get("isError"):
            body["error"] = text
        return {"status": 500 if r.get("isError") else 200, "headers": {}, "body": body}
    finally:
        p.kill()
        p.wait()
        for s in (p.stdin, p.stdout):
            if s:
                try:
                    s.close()
                except OSError:
                    pass

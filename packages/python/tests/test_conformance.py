from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

import pytest

from needkit import Need, NeedError, TransportError

ROOT = Path(__file__).parents[3]
SUITE = json.loads((ROOT / "conformance/policy.json").read_text("utf-8"))


@pytest.mark.parametrize("c", SUITE["cases"], ids=lambda c: c["name"])
def test_policy(c):
    seen, waits, script = [], [], list(c["script"])

    def http(**req):
        seen.append(req)
        assert script, "sent more requests than expected"
        r = script.pop(0)
        if "transport" in r:
            raise TransportError(r["transport"]["kind"], "x", r["transport"]["sent"])
        return {"status": r["status"], "headers": r.get("headers", {}), "text": json.dumps(r["json"])}

    secrets = c.get("secrets", SUITE["secrets"])
    x = c["expect"]
    result = error = None
    try:
        n = Need(registry=SUITE["registry"], config=c["config"], secret=secrets.get, transports={"http": http}, wait=waits.append)
        result = n.call(c["need"], c["input"], **({"idempotency_key": c["idempotencyKey"]} if "idempotencyKey" in c else {}))
    except NeedError as e:
        error = e
    assert [urlsplit(r["url"]).hostname.split(".")[0] for r in seen] == x["hosts"]
    if "error" in x:
        assert error is not None
        assert (error.code, error.outcome) == (x["error"]["code"], x["error"]["outcome"])
        if "lacks" in x["error"]:
            assert x["error"]["lacks"] not in str(error)
    else:
        assert error is None, error
        assert (result.provider, result.output) == (x["provider"], x["output"])
    if "to" in x:
        assert [json.loads(r["body"])["to"] for r in seen] == x["to"]
    if "waits" in x:
        assert waits == x["waits"]
    keys = [r["headers"].get("idempotency-key") for r in seen]
    if x.get("sameKey"):
        assert keys[0] and len(set(keys)) == 1
    if "key" in x:
        assert keys[0] == x["key"]


def load(folder):
    return {f.stem: {k: v for k, v in json.loads(f.read_text("utf-8")).items() if k != "$schema"} for f in sorted((ROOT / "registry" / folder).glob("*.json"))}


REGISTRY = {"needs": load("needs"), "providers": load("providers")}
TESTS = [(p, n, i, t) for p, d in REGISTRY["providers"].items() for n, how in d["implements"].items() for i, t in enumerate(how["tests"], 1)]


@pytest.mark.parametrize(("pid", "name", "i", "t"), TESTS, ids=[f"{p}-{n}-{i}" for p, n, i, _ in TESTS])
def test_provider(pid, name, i, t):
    sent = {}

    def reply(**req):
        sent.update(req)
        r = t["response"]
        return {"status": r["status"], "headers": r.get("headers", {}), "text": json.dumps(r["json"]) if "json" in r else r.get("text", "")}

    declared = REGISTRY["providers"][pid].get("secrets", {})
    n = Need(registry=REGISTRY, config={"providers": {pid: {"settings": t.get("settings", {})}}, "policy": {"retries": 0}},
             secret=lambda s: t.get("secrets", {}).get(s, f"TEST_{s}" if s in declared else None), transports={"http": reply})
    if "error" in t:
        with pytest.raises(NeedError) as e:
            n(name, t["input"], provider=pid)
        assert e.value.code == t["error"]
    else:
        assert n(name, t["input"], provider=pid) == t["output"]
    want = t.get("request")
    if want:
        if "url" in want:
            assert sent["url"] == want["url"]
            assert sent["method"] == want.get("method", "POST")
        for k, v in want.get("headers", {}).items():
            assert sent["headers"][k.lower()] == v
        if "json" in want:
            assert json.loads(sent["body"]) == want["json"]
        if "form" in want:
            assert dict(parse_qsl(sent["body"], keep_blank_values=True)) == want["form"]

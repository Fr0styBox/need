"""The JSON Schema subset that needs may use."""
from __future__ import annotations

import math
import re
from functools import lru_cache
from typing import Any

from .template import same, to_text


@lru_cache(maxsize=256)
def _pattern(p: str) -> re.Pattern[str]:
    # In JavaScript "$" only matches at the very end, so say that here too.
    return re.compile(re.sub(r"(?<!\\)\$$", r"\\Z", p), re.ASCII)


def _is(v: Any, t: str) -> bool:
    if t == "integer":
        return not isinstance(v, bool) and (isinstance(v, int) or (isinstance(v, float) and v.is_integer())) and abs(v) < 2**53
    if t == "number":
        return not isinstance(v, bool) and isinstance(v, (int, float)) and math.isfinite(v)
    kinds: dict[str, type] = {"string": str, "boolean": bool, "array": list, "object": dict, "null": type(None)}
    return isinstance(v, kinds[t])


def validate(schema: dict[str, Any], value: Any, path: str = "", errors: list[str] | None = None) -> list[str]:
    errors = [] if errors is None else errors
    at = path or "input"

    def fail(m: str) -> None:
        errors.append(f"{at} {m}")

    if "type" in schema:
        types = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        if not any(_is(value, t) for t in types):
            fail(f"must be {' or '.join(types)}")
            return errors
    if "enum" in schema and not any(same(e, value) for e in schema["enum"]):
        fail(f"must be one of {', '.join(map(to_text, schema['enum']))}")
    if isinstance(value, str):
        if len(value) < schema.get("minLength", 0):
            fail("must not be empty" if schema["minLength"] == 1 else f"must have at least {schema['minLength']} characters")
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            fail(f"must have at most {schema['maxLength']} characters")
        if "pattern" in schema and not _pattern(schema["pattern"]).search(value):
            fail(f"must match {schema['pattern']}")
    if _is(value, "number"):
        if "minimum" in schema and value < schema["minimum"]:
            fail(f"must be at least {to_text(schema['minimum'])}")
        if "maximum" in schema and value > schema["maximum"]:
            fail(f"must be at most {to_text(schema['maximum'])}")
    if isinstance(value, list):
        if len(value) < schema.get("minItems", 0):
            fail(f"must have at least {schema['minItems']} item(s)")
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            fail(f"must have at most {schema['maxItems']} item(s)")
        if "items" in schema:
            for i, v in enumerate(value):
                validate(schema["items"], v, f"{path}.{i}" if path else str(i), errors)
    if isinstance(value, dict):
        props = schema.get("properties", {})
        extra = schema.get("additionalProperties", True)
        for r in schema.get("required", []):
            if r not in value:
                errors.append(f"{path + '.' if path else ''}{r} is required")
        for k, v in value.items():
            p = f"{path}.{k}" if path else str(k)
            if k in props:
                validate(props[k], v, p, errors)
            elif extra is False:
                errors.append(f"{p} is not a known field")
            elif isinstance(extra, dict):
                validate(extra, v, p, errors)
    if "anyOf" in schema and not any(not validate(s, value, path) for s in schema["anyOf"]):
        names = [" and ".join(s["required"]) for s in schema["anyOf"] if s.get("required")]
        fail(f"needs {' or '.join(names)}" if names else "does not match any allowed form")
    return errors


def normalize(schema: dict[str, Any], value: dict[str, Any]) -> dict[str, Any]:
    out = {}
    for k, v in value.items():
        if v is None:
            continue
        v = list(v) if isinstance(v, tuple) else v
        out[k] = [v] if schema["properties"].get(k, {}).get("x-coerce") == "array" and not isinstance(v, list) else v
    return out

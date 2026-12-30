from __future__ import annotations

from typing import Any


class NeedError(Exception):
    """outcome tells whether the side effect may have happened:

    "not_done": the provider definitely did not act. Safe to try again.
    "unknown":  it may have acted. Check before you try again.
    "done":     it acted, but its reply could not be understood.
    """

    def __init__(self, code: str, message: str, *, outcome: str = "not_done", need: str | None = None, provider: str | None = None,
                 status: int | None = None, attempts: list[dict[str, Any]] | None = None, errors: list[str] | None = None) -> None:
        super().__init__(message)
        self.code, self.message, self.outcome = code, message, outcome
        self.need, self.provider, self.status = need, provider, status
        self.attempts, self.errors = attempts or [], errors
        self.retry_after: float | None = None

    def __str__(self) -> str:
        return self.message


class TransportError(Exception):
    """Raised by transports. sent=False promises that no request reached the provider."""

    def __init__(self, kind: str, message: str, sent: bool) -> None:
        super().__init__(message)
        self.kind, self.sent = kind, sent

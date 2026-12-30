/**
 * Outcome tells the caller whether the side effect may have happened:
 *   "not_done" - the provider definitely did not act. Safe to try again.
 *   "unknown"  - it may have acted (timeout, 5xx after sending). Check before trying again.
 *   "done"     - it acted, but the reply could not be understood.
 */
export class NeedError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "NeedError";
    this.code = code;
    this.outcome = details.outcome ?? "not_done";
    this.need = details.need;
    this.provider = details.provider;
    this.status = details.status;
    this.attempts = details.attempts ?? [];
    if (details.errors) this.errors = details.errors;
  }
  toJSON() {
    const { name, code, message, outcome, need, provider, status, attempts, errors } = this;
    return { name, code, message, outcome, need, provider, status, attempts, errors };
  }
}

/** Raised by transports. `sent: false` promises that no request reached the provider. */
export class TransportError extends Error {
  constructor(kind, message, sent) {
    super(message);
    this.name = "TransportError";
    this.kind = kind; // "network" | "timeout" | "too_large" | "blocked"
    this.sent = sent;
  }
}

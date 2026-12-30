# Settings

`need.json` sits in the folder you run from. Set `NEED_CONFIG` to use another file. Unknown settings are refused, so typing mistakes show up at once.

| Setting | What it does |
|---|---|
| `use` | Providers for each need, best first. A money need takes exactly one |
| `defaults` | Inputs to fill in when a call leaves them out |
| `providers.<id>.settings` | A provider's own settings, such as a domain, model or server address |
| `aliases.contacts`, `.models`, `.projects` | One name, with its value at each provider |
| `policy` | See below |
| `allow.exec`, `allow.mcp` | Providers that may run a program on this computer |
| `registry.local` | Folders with your own provider files |
| `registry.url`, `registry.publicKey` | Where `need update` gets signed updates |

If `use` does not name a need, any ready provider may do a read. A write runs only if exactly one provider has its key set.

An alias value of `true` means "this provider posts to one fixed place, and that place is right":

```json
{ "aliases": { "contacts": { "alerts": { "slack": "C0123", "discord": true } } } }
```

## Policy

| Name | Default | |
|---|---|---|
| `timeoutMs` | 30000 | 120000 for `text.generate`, 60000 for `text.embed` |
| `retries` | 2 | Extra tries with the same provider |
| `maxRetryAfterMs` | 10000 | A longer wait goes to the next provider instead |
| `maxBytes` | 5000000 | Largest reply |
| `breakerFailures`, `breakerMs` | 5, 30000 | When to pass over a failing provider, and for how long |
| `onUncertain` | `"stop"` | `"failover"` tries the next provider after an unclear write. **It can send twice.** Money ignores it |

You can set any of these for one call: `need(name, input, { timeoutMs: 5000 })`, or `need(name, input, timeout_ms=5000)` in Python.

## Keys

Need reads keys from the environment, then from `.env` beside `need.json`. To use a vault, pass your own function:

```js
import { createNeed } from "needkit";
const { need } = createNeed({ secret: async (name) => vault.read(name) });
```

In JavaScript, Node's own `fetch` ignores `HTTPS_PROXY` unless you turn that on in Node. Python follows it.

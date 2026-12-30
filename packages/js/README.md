# Need

**Ask for a result, not an API.** · [Try it in your browser](https://uniqueopensource.github.io/need/)

[![CI](https://github.com/uniqueopensource/need/actions/workflows/ci.yml/badge.svg)](https://github.com/uniqueopensource/need/actions/workflows/ci.yml)

```js
import need from "needkit";

await need("message.send", { to: "Ravi", text: "Order ready" });
await need("email.send", { to: "ravi@example.com", subject: "Order 12", text: "It is on the way" });
await need("payment.link", { amount: 50000, currency: "INR", description: "Order 12" });
```

You say what you need. A settings file says who does it: Slack or Telegram, Resend or Postmark, Stripe or Razorpay. Changing the provider takes one line in `need.json` and no change in your code.

<img src="https://uniqueopensource.github.io/need/demo.svg" alt="Terminal: a message is delivered by the first service, then by the second when the first goes down. An unclear payment is stopped instead of repeated." width="820">

Try that yourself, with no account and no key:

```sh
npx github:uniqueopensource/need demo
```

## Why

Every service has its own API, its own errors and its own way to change. Need puts that knowledge in one small, tested file per provider. When a provider changes its API, one person fixes one file and every app gets the fix.

- **No middleman.** Your app calls the provider directly. Your keys never pass through us.
- **Failover that does not send twice.** See below. This is the part most retry code gets wrong.
- **JavaScript, Python and AI agents.** Both libraries pass the same tests, and an MCP server is included.
- **No dependencies.** None, in either language.
- **Providers are data, not code.** A provider file cannot run anything on your computer unless you allow it by name.

## Failover that does not send twice

If a request times out, was the message sent? Nobody knows. Trying another provider could send it twice. Need therefore looks at what each job does and at what went wrong:

| | It surely did not happen<br>(refused, wrong key, no connection) | It may have happened<br>(timeout, server error, dropped line) |
|---|---|---|
| **read** (search, weather, AI text) | next provider | next provider |
| **write** (message, email, issue) | next provider | **stop and say so** |
| **money** (payment link) | stop | **stop and say so** |

Money never moves to another provider. When a provider supports idempotency keys, as Stripe and Resend do, Need may repeat an unclear request to that same provider with the same key.

Every error tells you which case you are in:

```js
try {
  await need("message.send", { to: "Ravi", text: "Order ready" });
} catch (e) {
  e.code;     // "timeout"
  e.outcome;  // "not_done" = safe to retry, "unknown" = check first, "done" = it worked, but the reply was strange
}
```

## Start

```sh
npm install github:uniqueopensource/need
npx needkit init message.send email.send
npx needkit doctor            # shows which keys are missing
```

`need.json` holds your choices. Keys stay in the environment or in `.env`.

```json
{
  "use": {
    "message.send": ["slack", "telegram"],
    "email.send": ["resend", "postmark"],
    "payment.link": "razorpay"
  },
  "defaults": { "email.send": { "from": "Shop <orders@example.com>" } },
  "aliases": {
    "contacts": { "Ravi": { "slack": "U024BE7LH", "telegram": "123456789" } }
  }
}
```

**Aliases make failover possible.** "Ravi" has a different address on each service. A provider that has no address for him is skipped, so his message cannot end up in the wrong place.

Python is the same:

```sh
pip install needkit
```

```python
from needkit import need, aneed

need("message.send", {"to": "Ravi", "text": "Order ready"})
await aneed("web.search", {"query": "monsoon forecast"})
```

Look before you send. `plan` shows the exact request, with keys hidden:

```sh
npx needkit plan payment.link amount=50000 currency=INR description="Order 12"
```

## For AI agents

```json
{ "mcpServers": { "need": { "command": "npx", "args": ["-y", "github:uniqueopensource/need", "mcp"], "cwd": "/path/to/your/project" } } }
```

The agent gets one short tool for each job you set up, not hundreds of endpoints. Tools that move money stay off unless you add `--allow-money`. When a result is unclear, the tool tells the agent not to try again. The server speaks MCP 2026-07-28 and the older versions.

## What it can do

<!-- registry:start -->
| Need | | Providers |
|---|---|---|
| `currency.rate` | Get an exchange rate | ExchangeRate-API (open access) ✓ live, Frankfurter ✓ live |
| `email.send` | Send an email | Brevo, Mailgun, Postmark, Resend ✓, SendGrid |
| `issue.create` | Open an issue or ticket | GitHub, GitLab, Linear |
| `message.send` | Send a chat message | Discord webhook ✓, Google Chat webhook, Mattermost webhook, Slack incoming webhook, Slack, Telegram bot |
| `payment.link` | Create a payment page for a customer | Paystack, Razorpay ✓, Stripe ✓ |
| `place.find` | Find where a named place is | OpenStreetMap Nominatim, Open-Meteo |
| `push.send` | Send a push notification to your own devices | Gotify, ntfy, Pushover |
| `sms.send` | Send a text message to a phone | Twilio, Vonage |
| `text.embed` | Turn text into vectors | Mistral, Ollama (on your computer), OpenAI |
| `text.generate` | Write text with an AI model | Anthropic, DeepSeek, Google Gemini ✓, Groq, Mistral, Ollama (on your computer), OpenAI, OpenRouter |
| `text.translate` | Translate text | DeepL ✓, Google Cloud Translation, LibreTranslate |
| `weather.now` | Get the current weather at a place | Open-Meteo, OpenWeather |
| `web.search` | Search the web | Brave Search, SearXNG (your own server), Serper, Tavily ✓ |

✓ = docs checked
<!-- registry:end -->

Run `npx needkit show <need>` for the inputs. Missing yours? [Add it](https://github.com/uniqueopensource/need/blob/main/CONTRIBUTING.md): one JSON file, usually under 40 lines.

You can also put your own files in a folder and add `"registry": { "local": ["./providers"] }` to `need.json`. A provider can be an HTTP or GraphQL API, a tool on an MCP server, or a program on your computer.

## How well is it tested?

This is a release candidate. Please read this part before you rely on it.

- Each provider file holds tests, and both languages must build the same request byte for byte.
- Those tests use **recorded example replies, not real accounts**. "Docs checked" in the table means that someone compared the file with the provider's current documentation. "Live" means that a real request of the same form worked. So far that is only true for the two currency services.
- Try a provider with a test key first. If it works, please [add the date](https://github.com/uniqueopensource/need/blob/main/CONTRIBUTING.md#mark-a-provider-as-live).

## What Need does not do

It does not replace APIs or MCP. It sits on top of them. It covers the common part of each job, so for a feature that only one provider has, call that provider directly. It does not stream AI text, receive webhooks or refresh OAuth tokens yet.

## More

[How it works](https://github.com/uniqueopensource/need/blob/main/docs/how-it-works.md) · [Provider file format](https://github.com/uniqueopensource/need/blob/main/docs/provider-format.md) · [Settings](https://github.com/uniqueopensource/need/blob/main/docs/settings.md) · [Security](https://github.com/uniqueopensource/need/blob/main/SECURITY.md) · [Contributing](https://github.com/uniqueopensource/need/blob/main/CONTRIBUTING.md)

Made by [uniqueoss](https://github.com/uniqueopensource). Apache-2.0.

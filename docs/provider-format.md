# Provider file format

One file, `registry/providers/<id>.json`, describes one service.

```json
{
  "$schema": "../schema/provider.schema.json",
  "name": "Example Mail",
  "docs": "https://example.com/docs/send",
  "hosts": ["api.example.com"],
  "secrets": { "EXAMPLE_API_KEY": { "description": "API key" } },
  "implements": {
    "email.send": {
      "ignores": ["cc", "reply_to"],
      "request": {
        "url": "https://api.example.com/send",
        "headers": { "authorization": "Bearer {{secret.EXAMPLE_API_KEY}}" },
        "json": { "from": "{{input.from}}", "to": "{{input.to}}", "subject": "{{input.subject}}", "text": "{{input.text}}", "html": "{{input.html}}" }
      },
      "errors": { "message": "{{body.error}}" },
      "output": { "id": "{{body.id}}" },
      "tests": [{
        "input": { "from": "a@x.com", "to": "b@x.com", "subject": "Hi", "text": "Hello" },
        "request": { "url": "https://api.example.com/send", "json": { "from": "a@x.com", "to": ["b@x.com"], "subject": "Hi", "text": "Hello" } },
        "response": { "status": 200, "json": { "id": "m1" } },
        "output": { "id": "m1" }
      }]
    }
  }
}
```

## Values

`{{path}}` puts in a value. Alone in a string, it keeps its type. If the value is missing, the whole field is left out, so optional inputs need no special care.

A request can read `input`, `settings` and `secret`. An output or error message can read `body`, `headers`, `status`, `input` and `settings`.

| Filter | |
|---|---|
| `default:x`, `else:settings.model` | Use this text, or another path, when the value is missing |
| `string`, `number`, `lower`, `upper`, `trim`, `json`, `base64` | Change the form |
| `join:,` `first` `remove:+` `get:input.to` | Lists, removing text, looking up a key |
| `addr_email`, `addr_name` | Split `Asha <asha@example.com>` |
| `path` | Keep `/` in a URL path (owner/repo) |
| `token` | Put a token in a URL path as it is. Only letters, digits, `_`, `-` and `:` |

| Block | |
|---|---|
| `{ "$if": "input.html", ... }` | Keep this object only if the value is there |
| `{ "$first": [a, b] }` | The first one that is there |
| `{ "$each": "input.to", "$as": { "email": "{{item}}" } }` | One entry for each item. Add `$where` to filter and `$join` to make one text |

## Request

`url` with `method` (default `POST`), `query`, `headers`, `basic` (`user` and `password`) and one of `json`, `form` or `text`. Instead of `url` you may use:

- `"exec": { "command": ["program", "{{input.text}}"], "stdin": "..." }`
- `"mcp": { "command": ["npx", "-y", "some-server"], "tool": "send", "arguments": { ... } }`. The reply is in `body.data` (structured) and `body.text`. On Windows, `npx` is a script and cannot start this way, so name the program itself, such as `node` with the path to the server.

## The rest

| Field | |
|---|---|
| `settings` | Values from `need.json`. `"url": true` marks a server address, and allows its host |
| `requires` | Extra inputs this provider must have |
| `ignores` | Inputs it cannot use. A call that sets one goes to another provider |
| `success` | For services that report errors with status 200: `{ "path": "body.ok", "equals": true }` |
| `errors.code`, `errors.map` | Turn the service's own codes into `auth_failed`, `rate_limited`, `rejected`, `provider_error` or `timeout`. Use `provider_error` when the job may have been done |
| `idempotencyHeader` | Only if the docs promise that a repeated key does nothing new |
| `checked` | Dates when someone checked the docs or made a live call |

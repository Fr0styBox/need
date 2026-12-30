# Security

Please report problems in private through GitHub: **Security → Report a vulnerability**. Do not open a public issue.

## What Need protects against

- **A bad provider file.** Files are data. They cannot run code, and requests can only go to the hosts listed in the file, over https.
- **Bad input.** Values are escaped for the place they go. An input cannot change the host, climb the path, add a header or be read as a template.
- **Leaking keys.** Redirects are not followed, because they could hand a key to another host. Keys are removed from errors and from `plan`. Events never include inputs or keys.
- **Doing something twice.** See the failover table in the README.
- **A tampered registry update.** Updates are off by default. When you turn them on, a bundle must carry an Ed25519 signature from the key in your `need.json`, and must be newer than the one you have.
- **Running programs.** `exec` and `mcp` providers need your permission in `need.json`, and never run through a shell.

## What it does not protect against

- Someone who can edit your `need.json`, `.env` or local provider files.
- A provider that is itself hacked or dishonest.
- An AI agent that you let send messages. It can still send a wrong message, so give it only the needs it should have.

No outside security review has been done yet.

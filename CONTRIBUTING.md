# Contributing

The most useful thing you can add is a provider. It is one JSON file, and you do not need to know the code.

## Add a provider

1. Copy a similar file in `registry/providers/`. For a simple key and JSON body, start from `resend.json`.
2. Change the address, the keys, and which input goes where. The [format guide](docs/provider-format.md) lists everything you can write.
3. Add at least one test: an input, the request it must make, an example reply from the provider's docs, and the output.
4. Run `node packages/js/bin/need.js check registry/providers/yours.json`.
5. Open a pull request with a link to the provider's documentation.

The check fails if your file silently drops something the caller asked for. Either send the input, or list it in `ignores`.

## Mark a provider as live

Make a real call with your own test account, for example:

```sh
node packages/js/bin/need.js call email.send --provider resend from=you@yours.com to=you@yours.com subject=Test text=Hello
```

If it worked, set `"checked": { "live": "2026-12-30" }` with today's date. Never paste a key, a phone number or a full reply into the pull request.

## Add a need

Open an issue first. A need must make sense for at least two providers, and its inputs should be the part they share. Choose the effect with care: `read`, `write` or `money` decides what happens after a failure.

## Change the code

```sh
node scripts/build-registry.mjs   # check the registry and copy it into both packages
node scripts/build-docs.mjs       # update the tables and types
(cd packages/js && npm test)
(cd packages/python && pip install -e '.[dev]' && pytest && mypy && ruff check src)
node conformance/parity.mjs       # both languages must build equal requests
```

A change in behaviour needs a case in `conformance/policy.json`, so that both languages follow it.

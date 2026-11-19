# Design

## Context

See proposal.md for why. Actions already take the environment as an `env` object: `bin/` passes
`process.env` to `download` and to each `ledger` action (`ledgerArgs`), and `lib/` reads settings
only from that object. The one fallback is `openLedger`'s default `env = process.env`, which every
caller overrides today. So a merged environment can be passed in at the two places in `bin/` with
no change to `lib/actions/`.

## Goals / Non-Goals

**Goals:**

- One flag that works however the tool is started (`npx`, an installed bin, `node bin/...`).
- The same layering as Node's `--env-file` and `op run`: the process environment wins.
- A `.env.op` file can't be mistaken for one holding secrets.

**Non-Goals:**

- A general config system, and changing `process.env` for anything outside the actions.

## Decisions

### Read with `readFile` and `util.parseEnv`, merge into a new object

`lib/env-file.mjs` exports `loadEnv({ path, env })`. It reads the file with `fs/promises`, parses
it with `node:util` `parseEnv` (Node's own `.env` grammar, the same one `--env-file` uses), and
returns `{ ...fileVars, ...env }`, a new object. `bin/` passes that object as `env`.

- **Alternative: `process.loadEnvFile(path)`.** Rejected. It's synchronous, which AGENTS.md rules
  out, and it writes into the global `process.env`, so precedence would be implicit and the file
  would also reach the color variables and anything else in the process. Parsing to an object
  keeps precedence in one line we own and test.
- **Precedence: process wins.** Node's `--env-file` and `loadEnvFile` both keep a variable that's
  already set (checked on Node 26). Matching them means `op run --env-file .env.op -- patent-fetch
  ... --env-file .env` gives `op run`'s resolved secrets priority, and plain settings come from
  `.env`. Passing `.env.op` itself as `--env-file` under `op run` is harmless for the same reason.

### `op://` values that nothing resolved are an error

After merging, any variable that came from the file (not the process) and whose value starts
`op://` is a usage error: `--env-file: USPTO_API_KEY is a 1Password reference; run under op run
--env-file <path>`. The value isn't printed. Checking only file-sourced values keeps the "one file
for both" setup working, since there `op run` has already set every reference.

Alternative: ignore such values. Rejected, because `USPTO_API_KEY=op://...` would be sent as the
API key, and ODP's auth error wouldn't say why.

### A per-command flag, given once

`--env-file` is an option of `download` and of each `ledger` subcommand, declared with
`multiple: true` (as `--store` is) so a repeat is caught rather than silently taking the last
value. It's loaded in each command's `run`, before the action, so it's in place before any check
that reads `env`, and a load error is an ordinary `UsageError`.

Alternative: a global flag before the subcommand (`patent-fetch --env-file .env download`). That
needs its own parsing in `main` ahead of the subcommand, and the per-command help already lists
every flag a command takes. Deferred until a command with no use for it would want it.

### Help and docs

Each taking command's help lists `--env-file <path>`, saying the process environment wins. The
README replaces the `node --env-file=.env bin/patent-fetch.mjs` lines from `add-store-seam` with
`patent-fetch --env-file .env` and the `op run` layering. `.env.example`'s header says the same.

### Quota and cost

| Request | Cost                                                         |
| ------- | ------------------------------------------------------------ |
| Any     | Unchanged. This change adds and removes no upstream request. |

## Risks / Trade-offs

- [A file sets the API key, and it ends up somewhere it shouldn't] → The key still lives only in
  the `env` object passed to actions, as before. No error or log prints a value from the file.
- [`parseEnv`'s grammar differs from a shell's] → It's Node's documented `.env` format, the same
  as `node --env-file`, so the docs' interim route and this flag read a file the same way. The docs
  say there's no `~` or `$VAR` expansion.
- [A value legitimately starts `op://`] → No variable the tool reads takes such a value.

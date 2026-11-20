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
  ... --env .env` gives `op run`'s resolved secrets priority, and plain settings come from
  `.env`. Unlike Node, an empty process value counts as unset, as it does everywhere else in
  `lib`, so a stray `USPTO_API_KEY=` in the shell doesn't hide the file's key.
- **Machine state stays put.** The file can't set `HOME` or `XDG_STATE_HOME`. They place the saved
  host name, so a project file that set them would make runs with and without `--env` disagree.
- **No secret-manager checks.** A value is used as written. An unresolved reference such as
  `op://...` isn't detected: it's sent as is and fails upstream. The tool stays neutral about how
  secrets get into the environment.

### A per-command flag

`--env` is a plain string option of `download` and of each `ledger` subcommand; given twice, the
last wins, as with other flags. It's loaded first in each command's `run`, so a load error is an
ordinary `UsageError` that comes before any other, whatever the command.

It's named `--env`, not `--env-file`, because Node (checked on 26.13) scans the whole command
line, even after the script name, for `--env-file`. It doesn't load a file named there, but it
exits 9 with `node: <path>: not found` when the file is missing, before the tool runs. So
`patent-fetch download --env-file ./nope.env` would never reach the tool's own error.

Alternative: a global flag before the subcommand (`patent-fetch --env .env download`). That
needs its own parsing in `main` ahead of the subcommand, and the per-command help already lists
every flag a command takes. Deferred until a command with no use for it would want it.

### Help and docs

Each taking command's help lists `--env <path>`, saying the process environment wins. The
README replaces the `node --env-file=.env bin/patent-fetch.mjs` lines from `add-store-seam` with
`patent-fetch --env .env` and the `op run` layering. `.env.example`'s header says the same.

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
- [A file passed as `--env` holds unresolved `op://` references] → The key is sent as written and
  ODP rejects it. Accepted, to keep 1Password out of the tool.

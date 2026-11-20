# Proposal

## Why

Settings come only from the environment, so a plain `.env` file today needs
`node --env-file=.env bin/patent-fetch.mjs ...`. Node's flags can't pass through `npx` or an
installed `patent-fetch` bin, and `add-cloud-store` adds four more variables. A flag of the tool's
own makes `.env` work from every way the tool is run.

## What Changes

- `--env-file <path>` on `download` and every `ledger` subcommand: the commands that read the
  environment. The file's variables fill in what the process environment doesn't set, so the
  process environment wins, as with Node's `--env-file` and under `op run`.
- Given once. A missing or unreadable file exits 1 with an error starting `--env-file:`.
- A value that is a 1Password reference (`op://...`) and isn't overridden by the process
  environment exits 1, telling the user to run under `op run`. This stops a `.env.op` file from
  being read as if it held the secrets.
- Docs replace `node --env-file=.env bin/patent-fetch.mjs` with `patent-fetch --env-file .env`.

## Out of scope

- Loading a file with no flag, such as `.env` in the current directory.
- More than one `--env-file`, and variable expansion (`$VAR`, `~`) inside the file.
- `list`, which reads no environment variables, and the color variables (`NO_COLOR`,
  `FORCE_COLOR`), which keep coming from the process environment only.
- Resolving `op://` references in the tool. `op run` does that.

## Depends on

`add-store-seam`, which adds `.env.example` and documents the interim `node --env-file` route.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli`: a new requirement for `--env-file`: which commands take it, precedence, and its errors.

## Impact

- Code: `bin/patent-fetch.mjs` (the flag, help text, and the merged environment passed to actions),
  and a small loader module in `lib/`.
- Docs: `README.md`, `docs/downloads.md`, `docs/ledger.md`, `.env.example`.
- No upstream requests change, and no new dependencies.

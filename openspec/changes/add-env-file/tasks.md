# Tasks

## 1. Loader

- [x] 1.1 Add `lib/env-file.mjs` with `loadEnv({ path, env })`: read with `fs/promises`, parse
      with `util.parseEnv`, and return a new object where `env` wins. Throw a `UsageError` starting
      `--env:` for an unreadable file. Verify with `test/env-file.test.mjs`: fills in an unset
      variable, keeps a set one, leaves `env` unchanged, and a missing file
- [x] 1.2 Run `npm run check` and verify it passes

## 2. CLI flag

- [x] 2.1 Add `--env` (`multiple: true`) to `download` and each `ledger` subcommand in
      `bin/patent-fetch.mjs`. Exit 1 with `--env:` when it's given more than once. Pass the
      loaded environment as `env` in place of `process.env`. Verify with CLI tests: a store
      directory from the file used by `download --check`, the process environment winning,
      a missing file, and the flag twice (each exit 1, `--env:`, no request)
- [x] 2.2 Add `--env <path>` to the help text of each taking command, and to the `--help`
      CLI tests' flag lists. Verify `list --env x` is still an unknown-flag usage error
- [x] 2.3 Run `npm run check` and verify it passes

## 3. Docs

- [x] 3.1 In `README.md`, replace the `node --env-file=.env bin/patent-fetch.mjs` lines with
      `patent-fetch --env .env`, plus the `op run --env-file .env.op -- patent-fetch ...
      --env .env` layering. Update `.env.example`'s header and mention the flag in
      `docs/downloads.md` and `docs/ledger.md`. Verify the documented commands match the help text
- [x] 3.2 Run `npm run check` and verify it passes

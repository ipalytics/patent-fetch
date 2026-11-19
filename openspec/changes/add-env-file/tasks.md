# Tasks

## 1. Loader

- [ ] 1.1 Add `lib/env-file.mjs` with `loadEnv({ path, env })`: read with `fs/promises`, parse
      with `util.parseEnv`, and return a new object where `env` wins. Throw a `UsageError` starting
      `--env-file:` for an unreadable file, and for a file-only value starting `op://`, naming the
      variable and not its value. Verify with `test/env-file.test.mjs`: fills in an unset
      variable, keeps a set one, leaves `env` unchanged, missing file, an unresolved `op://`
      reference (message has the name, not the value), and an `op://` value overridden by `env`
- [ ] 1.2 Run `npm run check` and verify it passes

## 2. CLI flag

- [ ] 2.1 Add `--env-file` (`multiple: true`) to `download` and each `ledger` subcommand in
      `bin/patent-fetch.mjs`. Exit 1 with `--env-file:` when it's given more than once. Pass the
      loaded environment as `env` in place of `process.env`. Verify with CLI tests: a store
      directory from the file used by `download --check`, the process environment winning,
      a missing file, the flag twice, and an unresolved `op://` key (each exit 1, `--env-file:`,
      no request)
- [ ] 2.2 Add `--env-file <path>` to the help text of each taking command, and to the `--help`
      CLI tests' flag lists. Verify `list --env-file x` is still an unknown-flag usage error
- [ ] 2.3 Run `npm run check` and verify it passes

## 3. Docs

- [ ] 3.1 In `README.md`, replace the `node --env-file=.env bin/patent-fetch.mjs` lines with
      `patent-fetch --env-file .env`, plus the `op run --env-file .env.op -- patent-fetch ...
      --env-file .env` layering. Update `.env.example`'s header and mention the flag in
      `docs/downloads.md` and `docs/ledger.md`. Verify the documented commands match the help text
- [ ] 3.2 Run `npm run check` and verify it passes

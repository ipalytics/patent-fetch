# Tasks

## 1. Store contract and disk store

- [x] 1.1 Add `lib/store/store.mjs` with the `StoreModule` and `Store` typedefs and `STORE_API = 1`,
      and verify `npm run check:types` passes
- [x] 1.2 Make `lib/store/disk.mjs` a `StoreModule`: `create({ location })` returning a store with
      `probe`, `get`, `put` (link or copy, record after file, `EEXIST` on an existing file),
      `local`, `adopt`, and `prepare`, reusing `record.mjs` and `staging.mjs`. Verify with a
      contract suite in `test/store-contract.test.mjs`: probe after put, put never replaces, get
      copies, and put leaves `from` in place
- [x] 1.3 Keep `hashFile` and the existing `probe` behavior, and verify `test/store.test.mjs` and
      `test/staging.test.mjs` pass unchanged
- [x] 1.4 Run `npm run check` and verify it passes

## 2. Registry and `--store`

- [x] 2.1 Add `lib/store/registry.mjs`: parse a location (a bare path, `file:`, or another scheme of
      two or more characters), import the module, check `apiVersion`, and call `create`. Verify
      with tests for a path, `file:///x`, `C:\x`, and `ftp://x` (a `UsageError` starting
      `--store:` that names `ftp`)
- [x] 2.2 Add `--store` to `download` in `bin/patent-fetch.mjs`, with `--store-dir` as shorthand.
      Verify CLI tests for `--store ./b`, for `--store` with `--store-dir` and for a repeated
      `--store` (both exit 1, `--store:`), and for no store (exit 1, `--store:`)
- [x] 2.3 Update the download help text for `--store` and verify the `--help` CLI test
- [x] 2.4 Run `npm run check` and verify it passes

## 3. Download run through the contract

- [x] 3.1 Route `lib/actions/download.mjs` through the `Store`: probe, adopt (via `local` and
      `adopt`), put from staging and then delete the staged file, `prepare` in the space check, and
      `local` in the capped-file message. Verify that every existing test in
      `test/download.test.mjs` and `test/download-signals.test.mjs` passes with only the
      `--store:` error text updated
- [x] 3.2 Verify the no-replace path still holds: a test where a file appears at the store path
      during a download still stops with exit 2 and keeps that file
- [x] 3.3 Run `npm run check` and verify it passes

## 4. Environment and docs

- [x] 4.1 Add `.env.example` with `USPTO_API_KEY`, `PATENT_FETCH_STORE_DIR`,
      `PATENT_FETCH_LEDGER_DIR`, and `PATENT_FETCH_HOST`, each with a one-line comment, and verify
      `git check-ignore .env.example` prints nothing while `git check-ignore .env.op` matches
- [x] 4.2 Document `--store` in `README.md` and `docs/downloads.md`, and running with `op run
      --env-file` or `node --env-file=.env` in `README.md`. Verify the documented commands match the
      help text
- [x] 4.3 Add a short "Stores" section to `docs/development.md`: the contract, the registry, and
      how to add a store. Verify that it names the files that exist
- [x] 4.4 Run `npm run check` and verify it passes

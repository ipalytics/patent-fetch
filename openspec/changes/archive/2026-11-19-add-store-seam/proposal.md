# Proposal

## Why

`add-cloud-store` adds a second store, and the vendor choice (R2, S3, others) may change. Today
`download` calls disk code directly, so a second store would mean branching through the whole run.
Putting stores behind one contract first, with disk as the only store, keeps the cloud change small
and lets later stores, including ones that don't speak S3, plug in without touching the core.

## What Changes

- A store contract that the download run uses for every store read and write. The disk store is
  rewritten as its first implementation. A store is picked by its location's URI scheme from a
  built-in list.
- `--store <location>` on `download`. A path or a `file:` URL names a disk store. `--store-dir`
  stays, as shorthand for `--store <path>`. The run takes one store for now.
- `.env.example` lists every environment variable the tool reads, with comments. The tool still
  reads only its process environment and never loads a file, so the variables can come from a
  shell, a `.env` file, or a secrets manager such as `op run --env-file`.
- Otherwise no behavior change: layout, records, staging, checks, output, and exit codes stay as
  they are.

## Out of scope

- Any store besides disk, more than one store per run, and filling one store from another. Those are
  `add-cloud-store`.
- Loading stores from outside packages, and publishing the contract as a typed API. Stores move to
  their own packages only when the tool is open-sourced.
- A config file, and the tool reading `.env` itself.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `file-stores`: the store can be given as `--store <location>`, and unknown location schemes are
  usage errors.

## Impact

- `lib/store/`: a contract module and a scheme registry. `disk.mjs` implements the contract.
- `lib/actions/download.mjs`: store reads and writes go through the contract.
- `bin/patent-fetch.mjs`: the `--store` flag and help text.
- New `.env.example`. Docs in `README.md`, `docs/downloads.md`, and `docs/development.md`.
- No upstream requests change, and no new dependencies.

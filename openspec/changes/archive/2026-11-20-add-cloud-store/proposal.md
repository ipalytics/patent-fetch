# Proposal

## Why

Each ODP bulk file allows 20 downloads per API key per year, and a spent download can't be undone.
`add-download` keeps files on one machine's disk. A cloud copy lets a fresh machine, or a runner
with little disk, reuse every file without asking ODP again, and feeds later processing in R2.

## What Changes

Builds on `add-download` (layout, records, staging, and the probe and judge flow) and on
`add-store-seam` (the store contract, the scheme registry, and `--store`).

- An S3 store, `--store s3://<bucket>[/<prefix>]`, off by default. It speaks the S3 API, so
  Cloudflare R2 (the target), AWS S3, and B2 are the same code with different endpoint and
  credential variables.
- A run takes an ordered list of stores, at most one of each kind, from repeated `--store` flags or
  `PATENT_FETCH_STORES`. Before any ODP request, a file is looked for in each store in order. A
  verified copy found in one fills the others, with no ODP request.
- A file counts as done only when it's verified in every store of the run.
- The S3 object's key is the disk store path under the optional prefix, and its record is the disk
  sidecar's fields as object metadata.
- The disk store becomes optional. A run with only an S3 store keeps one file at a time in staging
  (`--staging-dir` or `PATENT_FETCH_STAGING_DIR`) and deletes it after a verified upload. A checked
  file whose upload fails stays in staging, and the next run uploads it with no ODP request.
- A file filled from another store reports the new state `copied`, which counts as done.
- Only the disk store adopts a hand-saved file. A machine with no disk store gets a capped file into
  the S3 store with a short run that adds a disk store for that file's date: the file is adopted on
  disk, then uploaded.
- `.env.example` gains the S3 variables.

## Out of scope

- Stores besides disk and S3, two stores of one kind in a run (such as two buckets), and stores
  loaded from outside packages.
- A config file. Configuration stays flags and environment variables.
- Syncing or deleting beyond filling a store that lacks a file.
- Moving the download ledger to R2. That's its own change.
- Multipart upload. The largest file is 404 MB.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `file-stores`: a run's stores become an ordered list, and the change adds the S3 store, its keys,
  records, verification, and credentials, read order and filling across stores, done in every
  store, staging-only runs, checked copies in staging, and the manual-save route for machines with
  no disk store.
- `file-download`: the `copied` state, `--check` across stores, and progress and stall handling for
  copies between stores.
- `download-ledger`: a `bad` record for a remote copy that failed its checks, so later runs flag it
  without pulling it again.

## Impact

- New `lib/store/s3.mjs` registered for `s3:`, with SigV4 signing on `node:crypto`. No new
  dependencies.
- `lib/actions/download.mjs`: the per-file flow loops over stores and fills the missing ones.
- New environment variables: `PATENT_FETCH_STORES`, `PATENT_FETCH_STAGING_DIR`,
  `PATENT_FETCH_S3_ENDPOINT`, `PATENT_FETCH_S3_REGION`, `PATENT_FETCH_S3_ACCESS_KEY_ID`, and
  `PATENT_FETCH_S3_SECRET_ACCESS_KEY`. Credentials come from the environment only.
- R2 operations: `head` per file per run (Class B), `put` once per file (Class A), and `get` only to
  fill disk. None of these use ODP quota.

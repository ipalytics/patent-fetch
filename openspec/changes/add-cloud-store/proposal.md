# Proposal

## Why

Each ODP bulk file allows 20 downloads per API key per year, and a spent download can't be undone.
`add-download` keeps files on one machine's disk. A cloud copy lets a fresh machine, or a runner
with little disk, reuse every file without asking ODP again, and feeds later processing in R2.

## What Changes

Builds on `add-download`: its layout, records, staging, and per-file flow (probe, expected, judge).

- An optional cloud store, off by default: Cloudflare R2 through its S3-compatible API.
- Stores are an ordered list: disk, then cloud. Before any ODP request, a file is looked for in each
  store. A verified copy found in one fills the others, with no ODP request.
- A file counts as done only when it's verified in every configured store.
- The cloud object's key is the disk store's relative path under an optional prefix, and its record
  is the disk sidecar's fields as object metadata.
- The disk store becomes optional. A staging-only runner, with a cloud store and no disk store,
  keeps one file at a time in staging and deletes it after a verified upload.

## Out of scope

- Cloud stores other than R2, a config file, and named store instances. Another S3-compatible store
  later is new configuration, not a new code path.
- Syncing or deleting beyond filling a store that lacks a file.
- Moving the download ledger to R2. That's its own change.

## Capabilities

### New Capabilities

None. `file-stores` is created by `add-download`.

### Modified Capabilities

- `file-stores`: adds the cloud store, read order across stores, filling missing stores, cloud
  verification, done in every store, credentials, and staging-only runs.

## Impact

- New CLI flags and environment variables for the cloud store. Credentials come from the
  environment only.
- New `lib/` code for an S3-compatible store, plus SigV4 signing (see design.md, Open Questions).
- R2 operations: `head` per file per run (Class B), `put` once per file (Class A), and `get` only to
  fill disk. None of these use ODP quota.

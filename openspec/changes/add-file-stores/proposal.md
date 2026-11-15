# Proposal

## Why

Each ODP bulk file allows 20 downloads per API key per year, and a spent download can't be undone.
Every file we already hold, on this machine or in the cloud, must be reused before ODP is asked
again, so a fresh machine or a re-run spends no quota on files we have.

## What Changes

- Downloaded files are kept in a set of stores. Local disk is always on. A cloud store is optional
  and off by default.
- The cloud store is Cloudflare R2, reached through its S3-compatible API. Other S3-compatible
  stores (B2, S3) can be added later as configuration, but aren't in this change.
- Before any ODP request, a file is looked for on disk, then in the cloud store. A verified copy
  found in either fills the other, with no ODP request.
- A file counts as done only when it's verified in every configured store.
- Each verified file has a record (a sidecar on disk, object metadata in the cloud) holding the
  listing's size and our sha256. A file with no record is checked once against ODP's product
  listing. A file that fails a check is flagged, never downloaded again.
- A file downloaded by hand from the ODP website and saved at its disk path is reused like any held
  file, with no ODP download and no ledger record.

## Out of scope

- Splitting zips into per-patent files, or any processing of file contents.
- Cloud stores other than R2.
- Sharing the download ledger across machines. This must be settled before the first live USPTO
  download (see design.md, Open Questions).

## Capabilities

### New Capabilities

- `file-stores`: where downloaded files are kept, the order stores are checked before an ODP
  request, how a file is verified in each store, and when a file counts as done.

### Modified Capabilities

None.

## Impact

- New CLI configuration for the cloud store: on or off, bucket, endpoint, and credentials from
  environment variables only.
- New code in `lib/` for stores, with one S3-compatible implementation.
- Possibly one small dependency for S3 request signing (see design.md, Open Questions).
- Product listing calls for files with no record. They use the API's general quota, not a file's
  downloads.
- A documented manual download process in docs/, for files the ledger refuses.

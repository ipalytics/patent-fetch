# Proposal

## Why

One transient S3 failure stops a whole run. The first R2 backfill (2026-11-20: 4,058 files, 304 GB)
stopped twice: once on an HTTP 500 to a `HEAD`, and once on a dropped connection mid-upload. An
outside wrapper reran each after 5 minutes and both succeeded. S3 requests spend no ODP quota, so
retrying them is cheap and safe, and S3 SDKs do it by default.

## What Changes

- The S3 store retries a request that fails transiently: HTTP 5xx, HTTP 429 (S3 throttling, not
  ODP), a network error, or a stall. It makes at most 3 attempts, waiting 5 s and then 30 s.
- A 4xx other than 429, a 412 on upload, an abort, and a source file that doesn't match its record
  are never retried.
- An upload retried after a lost response may find its own object already there. When the object
  matches what was sent, the upload counts as done instead of `EEXIST`.
- Stderr says when a request is retried, with the failure and the wait, as for a listing retry.

## Out of scope

- Retries for ODP requests. Downloads spend quota and keep their stop-on-failure rules.
- Retrying the disk store.
- Configurable attempts or waits.
- Multipart upload, or resuming a partial transfer. A retried transfer starts from zero.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `file-stores`: S3 requests are retried on transient failures, and a retried upload that finds its
  own object counts as done.
- `file-download`: progress during waits includes S3 retries.

## Impact

- `lib/store/s3.mjs`: one retry loop around each request, with an injectable sleep for tests.
- `lib/store/store.mjs`, `lib/store/registry.mjs`, `lib/store/stores.mjs`: stores get the run's
  `progress` callback and `sleep` through `StoreOptions`, so a retry can be reported and tests don't
  wait.
- `lib/progress.mjs`: a `store-retry` event and its line.
- No new dependencies. No ODP requests and no ledger changes.

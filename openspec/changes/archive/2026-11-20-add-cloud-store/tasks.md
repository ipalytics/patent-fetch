# Tasks

Each group leaves `npm run check` green. Tests use fixtures or a local fake S3 on `node:http`, never
live ODP or R2 calls.

## 1. SigV4 signer

- [x] 1.1 Add `lib/store/sigv4.mjs` on `node:crypto`: header signing for `HEAD`, `GET`, and `PUT`
      with `x-amz-content-sha256: UNSIGNED-PAYLOAD`, canonical URI and query encoding per the AWS
      spec, and an injected clock. No dependencies. Verify with `test/sigv4.test.mjs` asserting
      AWS's published SigV4 test vectors (canonical request, string to sign, `Authorization`) as
      literal values
- [x] 1.2 Add a test that the secret key appears in neither the signed headers nor any error
      message, and run `npm run check`

## 2. S3 store

- [x] 2.1 Add a fake S3 server to `test/helpers.mjs` on `node:http`: `HEAD`, `GET`, and `PUT` with
      `If-None-Match: *` (412 when the key exists), user metadata, and scripted failures (500,
      403, stalled body). Verify it with the tests in 2.3
- [x] 2.2 Add `lib/store/s3.mjs` with `create` doing no I/O: parse `s3://<bucket>[/<prefix>]`,
      check the bucket name, drop a trailing `/`, reject userinfo, query, or fragment with a
      `--store:` error that never echoes userinfo, and require `PATENT_FETCH_S3_ENDPOINT`,
      `PATENT_FETCH_S3_ACCESS_KEY_ID`, and `PATENT_FETCH_S3_SECRET_ACCESS_KEY` (`UsageError` naming
      the variable), with `PATENT_FETCH_S3_REGION` defaulting to `auto`. `kind` is `s3`, and
      `location` is `s3://<bucket>[/<prefix>]`. Verify with `create` tests for each error and for
      the location
- [x] 2.3 Implement `probe` (one path-style `HEAD`; 404 is missing; metadata parsed back to a record
      and checked with `recordProblem` and the listing path; no metadata reports
      `no record in object metadata`; other statuses throw `StopError`; `structure: null`), `get`
      (stream to `to` with `wx`, deleting a partial file), and `put` (stream with `Content-Length`,
      record as `x-amz-meta-*`, `If-None-Match: *`, 412 as `EEXIST`, then a `HEAD` that must match
      size and record). Verify with S3 store tests against the fake, including the key with a
      prefix (`raw/uspto/ptgrxml/2024/ipg240102.zip`)
- [x] 2.4 Add byte progress and `--stall-timeout` watching to `get` and `put` (see `lib/stall.mjs`).
      Verify with a stalled-body test that settles within the timeout
- [x] 2.5 Register `s3` in `lib/store/registry.mjs`, and run the shared contract suite in
      `test/store-contract.test.mjs` against the S3 store and the fake. Verify the suite passes for
      disk and S3, and the unknown-scheme message now lists `s3`
- [x] 2.6 Add the four `PATENT_FETCH_S3_*` variables to `.env.example`, marking the keys secret,
      and run `npm run check`

## 3. Store lists and staging config

- [x] 3.1 Replace `storeLocation` in `lib/actions/download.mjs` with a resolver for an ordered list:
      repeated `--store`, else `--store-dir`, else `PATENT_FETCH_STORES` (comma-split, trimmed, an
      empty entry is a `--store:` error), else `PATENT_FETCH_STORE_DIR`. Open every store before any
      request and reject two of one kind. Until group 4, keep a guard that a run takes one store.
      Verify with tests for each spec scenario under "Store directory"
- [x] 3.2 Resolve staging as `--staging-dir`, else `PATENT_FETCH_STAGING_DIR` (empty counts as
      unset), else the disk store's `.staging`. A download run with no disk store needs one of the
      first two; `--check` needs none. Verify with tests for "Staging from the environment",
      "No staging directory", and "Check with only an S3 store"
- [x] 3.3 Update `--store` help in `bin/patent-fetch.mjs` (repeatable, `s3:`, `PATENT_FETCH_STORES`)
      and `--staging-dir` help (`PATENT_FETCH_STAGING_DIR`), add both variables to `.env.example`,
      and verify the CLI help test and `npm run check`

## 4. Per-file flow across stores

- [x] 4.1 Probe every store in order, judge each, and fetch the listing when any store needs it.
      Any `bad` flags the file with no fill and no ODP request. Adopt on disk when adoptable.
      Lift the one-store guard. Verify with tests for "Bad in any store" and adoption into a
      disk + S3 run ("New machine, one capped file")
- [x] 4.2 Pick the source: first held store with `local`, else first held store (pulled into
      staging, then size, sha256 against its record, and full zip test), else ODP through the
      existing ledger-gated path. A failed pull deletes the staged file and reports the object
      `bad`. Verify with tests for "In the S3 store only" and "Corrupt object", each asserting no
      ODP request
- [x] 4.3 Check staging space, then `prepare` each missing store that has it. Put to missing stores,
      those with `local` first, report `copied` when nothing came from ODP, and stop with exit 2 on
      `EEXIST`, leaving the file where it was. A failed put reports the file not done. Verify with
      tests for "Disk has it, S3 doesn't", "Another runner uploaded first", and "Upload fails", and
      that with disk alone the existing download tests pass unchanged
- [x] 4.4 Add `copied` to `FileState`, the summary order, and the done set. Add upload and pull
      progress events and their lines in `lib/progress.mjs`. Verify with tests for "A copied file",
      "One upload", "Check with a gap in one store", and the upload stall
- [x] 4.5 Document multi-store runs, read order (put disk first), `copied`, and the backfill command
      in `docs/downloads.md` and the README, and run `npm run check`

## 5. Staging-only runs and checked copies

- [x] 5.1 After a fetched or pulled file passes its checks, move the `.part` to
      `<staging>/<store path>` and write its record beside it. Delete both once any store holds
      the file. Verify with "Small-disk runner" (staging empty at the end)
- [x] 5.2 Before an ODP request, look for a checked copy, verify size, sha256, listing path, and
      `lastmodified`, and use it as the source. Delete a failing copy with a warning. `--check`
      ignores staging. Verify with "Upload failed last run" (no ODP request) and
      "Corrupt checked copy"
- [x] 5.3 For a capped file in a run with no disk store, make the message say to save it into a
      disk store and rerun that date with that store before the S3 store. Verify with a test on
      the message
- [x] 5.4 Document staging-only runs, keeping `--staging-dir` the same across runs, and the
      manual-save route in `docs/downloads.md`, and run `npm run check`

## 6. Integration

- [x] 6.1 Review the whole diff with `/code-review high`, focusing on quota paths (no ODP request
      for a file any store holds and verifies), `EEXIST` races, staging cleanup, and secrets never
      printed. Fix findings, and run `npm run check`

## 7. Review fixes

- [x] 7.1 Hash the bytes `put` sends in the S3 store, and throw a `SourceMismatchError` (storing
      nothing) when they don't match the record. The core flags the source copy `bad` (`sha256`)
      and goes on. Verify with "Disk copy rotted"
- [x] 7.2 Send `download-done` once the download passes its checks, and emit `downloaded` before a
      failed copy to a store stops the run. Verify with "Upload fails after a download"
- [x] 7.3 Add the ledger's `bad` record (`location`, `path`, `etag`, `reason`, `detail`), an `etag`
      on S3 probes, a `bad` append when a pull fails its checks, and a read that flags a recorded
      copy with the same ETag before any pull. With the ledger off, warn that the next run pulls it
      again. Verify with "Corrupt object, next run", "Corrupt object replaced", and "Read by
      another host"
- [x] 7.4 Say that the credentials need list permission when the bucket check gets a 403, and
      document it. Verify with "No list permission"
- [x] 7.5 Retry the bucket check on a later probe after a failed one; sign normalized header values
      but send them as given, and have the S3 `put` refuse a record value HTTP would trim
- [x] 7.6 Probe a file's stores in parallel; share one progress helper for `download-done` and
      `copy-done`; add `copied` to `download`'s `@returns` doc. Run `npm run check`

## Workflow follow-up

- Live checks (Ryan, via `op run --env-file .env.op -- ...`): a one-date download into a disk store
  plus `s3://ipa-patents-bulk/raw`, then `--check` with only the S3 store; then the full backfill
  (`download --store <disk> --store s3://ipa-patents-bulk/raw`), expecting no ODP downloads and one
  `head` and one `put` per file.
- Archive with `/opsx:archive add-cloud-store`.

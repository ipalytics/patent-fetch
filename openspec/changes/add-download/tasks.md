# Tasks

Read `design.md` first. Specs: `specs/file-download/spec.md`, `specs/file-stores/spec.md`. Tests use
fixtures or simulated responses, never live ODP calls.

## 1. Zip checks

- [ ] 1.1 Add a test helper that writes small zips in memory: stored and deflate entries, Zip64
      records, a truncated copy, a bad CRC, and an unsupported method (e.g. 9). Verify that a
      generated stored zip's bytes start with `PK\x03\x04` and end with an EOCD record.
- [ ] 1.2 Add `lib/zip.mjs` `checkStructure({ path })`: EOCD (and the Zip64 locator), then parse the
      central directory, and check that each entry's offset and compressed size fit inside the file.
      It returns `{ ok: true }` or `{ ok: false, reason }`. Verify with tests: good stored, deflate,
      and Zip64 zips pass; truncated, HTML, and empty files fail with literal reasons.
- [ ] 1.3 Add `checkFull({ path })`: inflate each entry (stored or deflate) and compare
      `zlib.crc32` and the size with the central directory. Other methods fail with `zip-method`.
      Verify with tests: good zips pass; bad CRC fails `zip`; method 9 fails `zip-method`.
- [ ] 1.4 `npm run check` passes.

## 2. Disk store and records

- [ ] 2.1 Add `lib/store/layout.mjs`: the store path for `{ source, path }` (lowercased
      `<source>/<product>/<year>/<file>`) and its record path. Verify with literal tests for
      `PTGRXML/2024/ipg240102.zip`, an APS path, and an `_r1` revision.
- [ ] 2.2 Add `lib/store/record.mjs`: the record typedef (`v`, `path`, `filesize`, `sha256`,
      `lastmodified`, `verifiedat`, `arrived`), a validator, and an atomic write (temp file plus
      rename). Verify with tests: round trip, a missing field, a non-integer `filesize`, a bad
      `arrived`, and invalid JSON (all rejected).
- [ ] 2.3 Add `lib/store/disk.mjs` `probe({ root, source, path })` returning `{ present, size,
      record, recordError, structure }`. Verify with temp dir tests: missing, present with record,
      present without record, orphan record, and unreadable record.
- [ ] 2.4 Add `lib/store/judge.mjs` `judge({ probe, listing, check })` returning `held`,
      `adoptable`, `missing`, or `bad` with a reason (`size`, `zip`, `zip-method`, `record`,
      `changed`). `listing` is the file's listing entry or `undefined`. Verify with a table test
      covering every scenario in `specs/file-stores/spec.md`.
- [ ] 2.5 Add staging helpers: the `.part` path, deleting a leftover, the move into the store
      (rename, else copy then delete), and the free-space check (`fs.statfs` on staging, plus the
      store when `dev` differs, against `size + 256 MiB`). Verify with tests: a leftover is
      removed, a cross-directory move works, and the space check takes an injected `statfs` and
      gives `no-space` at the boundary.
- [ ] 2.6 `npm run check` passes.

## 3. ODP client

- [ ] 3.1 Add a fake ODP for tests in `test/helpers.mjs`: two `node:http` servers (API and signed
      host) with scripted responses per path, recording each request's headers. Verify with a smoke
      test that a scripted 302 points at the signed server.
- [ ] 3.2 Add `lib/odp.mjs` `fetchListing({ product, apiBase, key, sleep })`: paging, union by
      `fileName`, `fileSize` as a safe integer, pages at least 1 s apart, and one retry after at
      least 5 s on a network error or 5xx. A 429 throws a typed error for the caller to record.
      Verify with fake ODP tests: two pages then an empty one, a page with no new names, 503 then
      200, 503 twice (stop), 429 (no retry), non-JSON (stop), and an unsafe `fileSize` (stop).
      `sleep` is injected, so tests don't wait.
- [ ] 3.3 Add `download({ uri, apiBase, key, partPath, signal })`: the URI must be under the API file
      path; first leg with the key and manual redirect; second leg with only `user-agent`; stop on
      a same-host redirect. It streams to `.part` while computing the sha256, then classifies the
      result as `ok`, `html`, `rejected`, `quota-429`, or `http-error` with a non-secret `detail`
      (status, bytes, `Expires`, URL without query). Verify with fake ODP tests for each class.
      Also assert that the signed server never sees `x-api-key`, and that no `detail` value
      contains the key or a query string.
- [ ] 3.4 `npm run check` passes.

## 4. The download run

- [ ] 4.1 Add `lib/actions/download.mjs` implementing the flow in design.md ("Per-file flow"): it
      resolves the range through `list`, probes, fetches each needed listing once, adopts, checks
      space, reserves through `withRun`/`attempt` when the ledger is on, sends, stores, and writes
      the record. Pacing is at least 5 s between download starts, with `sleep` injected. Any
      non-`ok` download stops the run. It yields per-file results. Verify with fake ODP tests,
      ledger off: all held (zero requests), one missing (`downloaded`, record `arrived: "api"`),
      unrecorded held file (`adopted`, `manual`), `unlisted`, `changed`, `no-space` (nothing
      sent), and HTML on the signed leg (stop, `.part` gone).
- [ ] 4.2 Wire in the ledger: refusals map to `refused` or a stop, a listing 429 becomes
      `recordBlock`, a blocked key sends no listing call, and the off notice is printed. Verify with
      fake ODP tests using `test/fixtures/ledger/`-style dirs: `quota-cap` is `refused` and the run
      continues, `needs-allow-repeat` stops, a download 429 is `quota-429` and stops, a listing 429
      appends a `block`, a blocked key gives zero requests, and a `no-space` skip appends nothing.
- [ ] 4.3 Signals with the ledger off: the first SIGINT aborts, deletes the `.part`, and exits 2.
      Verify with a child-process test modeled on `test/fixtures/ledger-run-child.mjs`.
- [ ] 4.4 Add `--check`: no downloads, no record, staging, or ledger writes except a listing 429's
      `block`, and no lock otherwise; `adoptable` and `missing` states. Verify with tests: a
      complete set gives exit 0 and zero requests; gaps give exit 2; the tree is byte-for-byte
      unchanged after a check.
- [ ] 4.5 `npm run check` passes.

## 5. CLI and docs

- [ ] 5.1 Add `download` to `bin/patent-fetch.mjs`. Flags: the range flags, `--store-dir`,
      `--staging-dir`, `--check`, the ledger flags (`--ledger-dir`, `--no-ledger`, `--source`,
      `--key-label`, `--host`, `--allow-repeat`, `--on-busy`, `--wait-max`), and `--help`. Results
      are JSON Lines on stdout, with the summary on stderr. Verify with CLI tests (no network):
      `--help`, missing `--store-dir` (exit 1, `--store-dir:`), missing `USPTO_API_KEY` (exit 1),
      a bad range (exit 1), and `--check` on a fully recorded temp store (exit 0, literal stdout
      lines).
- [ ] 5.2 Write `docs/downloads.md` per design.md ("Docs"), terse. Add a `download` section to
      `README.md` linking it, and point `docs/ledger.md`'s manual link section at it. Verify that
      every flag, state, and reason in the docs matches `download --help` and the specs.
- [ ] 5.3 `npm run check` passes.

## Workflow follow-up

- Ryan, before the first live pull: run `download --check`, then `download`, against the files
  already on hand, saved at the new layout. That costs listing calls only. Confirm adoption and the
  zip methods on real ODP files, including the large APS file.
- Archive the change after review.

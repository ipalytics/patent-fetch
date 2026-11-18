# Tasks

## 1. A check that ends itself

- [x] 1.1 Move `stallWatch` from `lib/odp.mjs` into its own module (design §2), and use it from
      `lib/odp.mjs` unchanged. Verify: the existing stall tests in
      `test/odp.test.mjs` and `test/download.test.mjs` pass as they are.
- [x] 1.2 Give `checkFull` a `stallMs` option and an optional read-stream factory (design §1, §5).
      Restart the idle timer on each chunk read and each entry start. Race the work against the
      stall and the caller's signal; when it loses, destroy the entry's streams best effort and
      settle at once with a stall error (or the abort reason). In `test/zip.test.mjs`, add a
      `checkFull: stall` suite: a never-reading stream with `stallMs: 50` rejects as a stall in
      under 1 s; the same stream with an aborted signal rejects with `AbortError` in under 1 s; a
      stream that sends a chunk every 30 ms with `stallMs: 50` passes. Existing `checkFull` tests
      pass unchanged.
- [x] 1.3 `npm run check` passes.

## 2. Stalled checks in a run

- [x] 2.1 In `lib/odp.mjs`, pass `stallMs` to the check after a download, take an optional `check`
      (default `checkFull`), and turn a stall into `{ result: "stalled", detail: { ...facts,
      stage: "check", stallMs } }` (design §3). In `test/odp.test.mjs`, a stuck check returns
      `stalled` with that detail and the `.part` is gone.
- [x] 2.2 In `lib/actions/download.mjs`, give the download action an optional `check` for tests.
      Make `describeStall` say `zip check stalled, with no data read for <n>s` when `stage` is
      `check`, and pass `stallMs` to the adoption check. Stop the run on a stalled adoption check,
      leaving the file in place with no record and printing no line for it. In
      `test/download.test.mjs`, assert the literal stderr message and exit 2 for each scenario under
      "Stall timeout" in the `file-download` delta, both with the ledger off and on (a `stalled`
      outcome with `stage: "check"`, per the `download-ledger` delta), and that the next run without
      `--allow-repeat` is refused.
- [x] 2.3 In `test/fixtures/download-child.mjs` and `test/download-signals.test.mjs`, add the
      "Abort during a stuck zip check" scenario: a child whose check never reads gets SIGTERM, then
      exits 2 within 1 s with the `.part` gone and, with the ledger on, an `aborted` outcome. Also
      check that a child whose check stalls (`--stall-timeout 1s`) exits 2 by itself, with no
      signal.
- [x] 2.4 In `docs/downloads.md`, extend the `download stalled` row and the stopping section to cover
      a stalled zip check and what to do next (rerun with `--allow-repeat` after a download, a plain
      rerun after an adoption). Verify by reading the table against the stop messages in the tests.
- [x] 2.5 `npm run check` passes.

## 3. Review follow-ups

- [x] 3.1 In `lib/stall.mjs`, make `touch` refresh one timer, and add `watched` and `StallError`
      (design §1–§3). Move `checkFull`'s race onto it, untracking each entry's streams once they
      finish, and give `OpenStream` one object argument. Rename `ZipStallError` to `StallError`
      in callers and tests. Verify: existing `checkFull: stall` tests pass with the new name.
- [x] 3.2 In `lib/zip.mjs`, report damage only for a zlib error and rethrow other stream errors
      (design §5). In `test/zip.test.mjs`, a stream that errors with EIO rejects with that error,
      for both a stored and a deflated entry, and a corrupt deflate stream still returns
      `{ ok: false, reason: "zip" }`.
- [x] 3.3 Run `hashFile({ path, signal, stallMs, openStream })` under `watched` (design §3), and in
      the download action take an optional `hash` and stop on a `StallError` from either the check
      or the hash. In `test/download.test.mjs`, a hash that never reads stops the run with
      `hashing stalled, with no data read for 1s; left the file in place ...`, writing no record.
- [x] 3.4 Build the after-download stall message from `StallError` (design §4), share the stuck
      stream from `test/helpers.mjs`, and make "a slow but moving read passes" use 8 chunks 50 ms
      apart with `stallMs: 250`.
- [x] 3.5 `npm run check` passes.

## Workflow follow-up

- After merge, update the run checkout (`git -C ~/scm/ipa/patent-fetch-run checkout --detach main`)
  before the next unattended run.
- Archive the change once it's reviewed and committed.

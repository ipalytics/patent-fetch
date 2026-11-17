# Tasks

## 1. A check that ends itself

- [ ] 1.1 Move `stallWatch` from `lib/odp.mjs` into its own module with an `unref`'d timer (design
      §2), and use it from `lib/odp.mjs` unchanged. Verify: the existing stall tests in
      `test/odp.test.mjs` and `test/download.test.mjs` pass as they are.
- [ ] 1.2 Give `checkFull` a `stallMs` option and an optional read-stream factory (design §1, §5).
      Restart the idle timer on each chunk read and each entry start. Race the work against the
      stall and the caller's signal; when it loses, destroy the entry's streams best effort and
      settle at once with a stall error (or the abort reason). In `test/zip.test.mjs`, add a
      `checkFull: stall` suite: a never-reading stream with `stallMs: 50` rejects as a stall in
      under 1 s; the same stream with an aborted signal rejects with `AbortError` in under 1 s; a
      stream that sends a chunk every 30 ms with `stallMs: 50` passes. Existing `checkFull` tests
      pass unchanged.
- [ ] 1.3 `npm run check` passes.

## 2. Stalled checks in a run

- [ ] 2.1 In `lib/odp.mjs`, pass `stallMs` to the check after a download, take an optional `check`
      (default `checkFull`), and turn a stall into `{ result: "stalled", detail: { ...facts,
      stage: "check", stallMs } }` (design §3). In `test/odp.test.mjs`, a stuck check returns
      `stalled` with that detail and the `.part` is gone.
- [ ] 2.2 In `lib/actions/download.mjs`, give the download action an optional `check` for tests.
      Make `describeStall` say `zip check stalled, with no data read for <n>s` when `stage` is
      `check`, and pass `stallMs` to the adoption check. Stop the run on a stalled adoption check,
      leaving the file in place with no record and printing no line for it. In
      `test/download.test.mjs`, assert the literal stderr message and exit 2 for each scenario under
      "Stall timeout" in the `file-download` delta, both with the ledger off and on (a `stalled`
      outcome with `stage: "check"`, per the `download-ledger` delta), and that the next run without
      `--allow-repeat` is refused.
- [ ] 2.3 In `test/fixtures/download-child.mjs` and `test/download-signals.test.mjs`, add the
      "Abort during a stuck zip check" scenario: a child whose check never reads gets SIGTERM, then
      exits 2 within 1 s with the `.part` gone and, with the ledger on, an `aborted` outcome. Also
      check that a child whose check stalls (`--stall-timeout 1s`) exits 2 by itself, with no
      signal.
- [ ] 2.4 In `docs/downloads.md`, extend the `download stalled` row and the stopping section to cover
      a stalled zip check and what to do next (rerun with `--allow-repeat` after a download, a plain
      rerun after an adoption). Verify by reading the table against the stop messages in the tests.
- [ ] 2.5 `npm run check` passes.

## Workflow follow-up

- After merge, update the run checkout (`git -C ~/scm/ipa/patent-fetch-run checkout --detach main`)
  before the next unattended run.
- Archive the change once it's reviewed and committed.

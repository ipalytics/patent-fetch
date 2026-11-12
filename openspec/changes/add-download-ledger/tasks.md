# Tasks

## 1. Test harness and CLI skeleton

- [ ] 1.1 Add an `npm test` script (`node --test test/`) and add it to `npm run check`. Update the
      Commands block and the "No tests yet" note in AGENTS.md. Verify with a trivial
      `test/cli.test.mjs` that runs the CLI with `--help` and expects exit 0.
- [ ] 1.2 Replace the greeting in `bin/patent-fetch.mjs` with `parseArgs`-based subcommand dispatch
      (`ledger init | status | link | import | unlock | unblock`), the shared `--data-dir` and `--key-label` flags,
      and exit codes 0, 1, and 2. Verify with tests: an unknown subcommand exits 1, and `--help`
      lists the ledger commands.
- [ ] 1.3 `npm run check` passes.

## 2. Records and reading

- [ ] 2.1 Add `lib/ledger/records.mjs` with JSDoc typedefs for `reserve` (with `file` and `path`),
      `outcome`, `block`, and `unblock` records, a validator, and the key guard that refuses a line containing the API
      key's value. Verify with unit tests for valid records, invalid records, a `path` holding a
      query string (rejected), and a line holding a fake key.
- [ ] 2.2 Add a JSONL reader: ignore and warn on a torn final line, and fail with the line number
      on a bad line anywhere else. Verify with fixture files in `test/fixtures/ledger/` for a
      clean file, a torn final line, and a corrupt middle line.
- [ ] 2.3 Add an append that writes one line, then `fsync`s. Verify with a test that the line ends
      with `\n` and earlier bytes are unchanged.
- [ ] 2.4 `npm run check` passes.

## 3. Counting, cap, and reserve-then-count

- [ ] 3.1 Add `lib/ledger.mjs` with `open`, `count`, `reserve`, and `recordOutcome`, taking an
      injectable clock. `count` covers the last 365 days, excludes `sent: false`, and includes
      unresolved reservations. Verify with tests for aging out at 366 days, refused reservations
      not counting, and unresolved reservations counting.
- [ ] 3.2 Have `reserve` append and flush, then count including itself. It returns "send", or it
      records `sent: false` with `quota-cap` (count > 15) or `needs-allow-repeat` (an earlier
      attempt that wasn't ok or has no outcome, and no allow-repeat). Verify with tests for the
      14th to 15th (allowed), the 15th to 16th (refused), allow-repeat still being capped, and the
      reservation being on disk before "send" is returned. Use a fake sender, with no network.
- [ ] 3.3 Add `lib/ledger/link.mjs`, with both URL templates as constants: the file link from
      `path`, and the product page as a fallback. Make the `quota-cap` refusal message include the
      link. Verify with tests: a recorded path gives the `ui/` link, no path gives the product page
      in lower case, and the refusal message holds the link.
- [ ] 3.4 Add the 429 rules: `recordOutcome` accepts `quota-429`, `recordBlock` appends a `block`
      record, and `blockState` returns whether the key is blocked and when it lifts (the first Sunday
      00:00 UTC after the latest 429 not followed by an `unblock`). `reserve` refuses with
      `key-blocked` while blocked and `likely-capped` for 429s in two reset weeks, and `quota-429`
      doesn't trigger `needs-allow-repeat`. Verify with injected-clock tests: blocked mid-week, lifted
      at Sunday 00:00 UTC (a 429 at Saturday 23:00 is free at Sunday 00:01), lifted by `unblock`, a
      second-week 429 giving `likely-capped`, `--allow-repeat` lifting it, and a lone 429 needing no
      `--allow-repeat`.
- [ ] 3.5 Have `open` fail when `attempts.jsonl` is missing, as a stop error the CLI maps to exit 2. Verify with a test.
- [ ] 3.6 Write JSDoc for the `lib/ledger.mjs` exports, describing the reserve → send →
      `recordOutcome` contract the download command must follow, including: on any 429, record
      `quota-429` (or `recordBlock`), send nothing more, and exit 2.
- [ ] 3.7 `npm run check` passes.

## 4. Lock

- [ ] 4.1 Add `lib/ledger/lock.mjs`: exclusive create of `ledger.lock` with
      `{pid, host, runId, startedAt}`, release in `finally` and on SIGINT and SIGTERM. A lock is
      stale only for the same host with a dead pid (`ESRCH`). Verify with tests: a busy live lock,
      a stale lock taken over with a warning, a lock from another host treated as busy, and the
      lock gone after a thrown error.
- [ ] 4.2 Add `--on-busy stop|wait` (default `stop`) and `--wait-max` (default `30m`) with a 5 s
      poll, using an injectable timer in tests. Verify with tests: stop exits 2 naming the holder,
      and wait takes the lock once it's released.
- [ ] 4.3 Add `ledger unlock`. Verify with a test that it removes the lock and exits 0, and exits 0
      with a note when there's no lock.
- [ ] 4.4 `npm run check` passes.

## 5. Ledger commands

- [ ] 5.1 `ledger init` creates `<data-dir>/ledger/<key-label>/attempts.jsonl`. It refuses with
      exit 2 if the file exists. Verify with tests in a temp dir.
- [ ] 5.2 `ledger status [<product>/<file>] [--json]` reads without the lock and prints the count,
      last attempt, unresolved flag, and, for capped files, the manual link, or one file's
      records. When the key is blocked, it first prints the 429's time and when the block lifts.
      Verify with tests, including a capped file's row, a blocked key, and status while another
      runner's lock is present.
- [ ] 5.3 `ledger link <product>/<file>` prints the manual link without taking the lock, and exits 0. Verify with tests for a file with a recorded path, and an unknown file that falls back to
      the product page.
- [ ] 5.4 `ledger import <path>` takes the lock and union-merges by id from an `attempts.jsonl`. It
      creates the ledger if missing. Verify with tests that a re-import adds 0 and that counts
      never go down.
- [ ] 5.5 Detect and import the spike `ledger.json` format, with ids from sha256(file + "\n" +
      at), and `path` from `complete.sourceUrl` when present. Verify with a sanitized fixture of
      31 files, one attempt each: every file has a count of 1, files with a source URL have a
      `path`, and a re-import adds 0.
- [ ] 5.6 Add `ledger unblock`: takes the lock and appends an `unblock` record, or exits 0 with a
      note when the key isn't blocked. Verify with tests for both.
- [ ] 5.7 Document the `ledger` commands (including `link` and when to use the manual link, and
      `unblock` and when a 429 is safe to clear), flags,
      exit codes, and the spike import step in README.md. Verify that the documented commands run
      as written against a temp data dir.
- [ ] 5.8 `npm run check` passes.

## Workflow follow-up

- Ryan runs `ledger import` on the real spike `ledger.json` and checks `ledger status` shows 31
  files with a count of 1 each.
- Point `add-file-stores` design.md Open Question 1 at this change and the planned R2 follow-up.
- Propose the R2 ledger follow-up after `add-file-stores`, and check R2's conditional PUT and LIST
  consistency first.
- Adopting a manually downloaded file (from the manual link) belongs with adopting existing files:
  check its size and hash against the listing, record its source as `manual`, and make no ODP
  request. Add it to `add-file-stores` or its own change.
- Ryan checks the manual link for one capped-style file in a logged-in browser, to confirm the
  `ui/` template beyond the one PTAPPCLM observation.
- Archive after review.

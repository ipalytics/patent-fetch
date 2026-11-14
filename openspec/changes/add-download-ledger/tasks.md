# Tasks

## 1. CLI entries

The CLI dispatch table, exit codes, `lib/urls.mjs`, and `npm test` come from `add-list-command`.

- [ ] 1.1 In `bin/patent-fetch.mjs`, add shared option objects for `--data-dir` and `--key-label`,
      and widen `Command.options` to allow boolean flags (`--allow-repeat`). Verify that `list`
      tests still pass.
- [ ] 1.2 Add nested dispatch and positionals to the `COMMANDS` table: an entry may carry
      `subcommands`, and a command declares its positionals, which turns on `allowPositionals`.
      Verify with CLI tests that `list` is unchanged, a missing or extra positional is a usage error
      (exit 1) that starts with the command, and an unknown subcommand exits 1.
- [ ] 1.3 Add `StopError` to `lib/errors.mjs` and have the CLI print it as `patent-fetch: <message>`
      and exit 2. Verify with a test that a thrown `StopError` gives one stderr line and exit 2, and
      that `UsageError` still gives exit 1.
- [ ] 1.4 Add `ledger init | status | import | unlock | unblock` to the table, with help text. The
      manual download link is `webUrl(path)` from `lib/urls.mjs`. Verify with CLI tests that
      `--help` lists the ledger commands.
- [ ] 1.5 `npm run check` passes.

## 2. Records and reading

- [ ] 2.1 Add `lib/ledger/records.mjs` with JSDoc typedefs for `reserve` (with `file` and `path`),
      `outcome`, `block`, and `unblock` records, a validator, and the key guard that refuses a line containing the API
      key's value. Verify with unit tests for valid records, invalid records, a `path` holding a
      query string (rejected), and a line holding a fake key.
- [ ] 2.2 Add a JSONL reader: ignore and warn on a torn final line, and fail with the line number
      on a bad line anywhere else. Verify with fixture files in `test/fixtures/ledger/` for a
      clean file, a torn final line, and a corrupt middle line.
- [ ] 2.3 Add an append that writes one line, then `fsync`s. If the file doesn't end in `\n`, it
      first truncates back to the last newline and warns with the fragment's length. Verify with
      tests: the line ends with `\n`, earlier lines are unchanged, and an append after a torn final
      line leaves a file that reads back with no corrupt line.
- [ ] 2.4 `npm run check` passes.

## 3. Counting, cap, and reserve-then-count

- [ ] 3.0 In `lib/dates.mjs`, add `yearWindowStart` (the earlier of now minus 365 days and Jan 1
      00:00 UTC), `nextResetAfter` (the first Sunday 00:00 UTC after a time), and `resetWeek`.
      Verify with literal-value tests: mid-year, Dec 31 of a leap year (Jan 1 wins), the exact-start
      boundary, a 429 on Saturday 23:00 (reset at the next Sunday 00:00), and one exactly at Sunday
      00:00 (reset a week later).
- [ ] 3.1 Add `lib/ledger.mjs` with `open`, `count`, `reserve`, and `recordOutcome`, taking an
      injectable clock. `count` uses the window from 3.0, excludes `sent: false`, and includes
      unresolved reservations. Verify with tests for aging out at 366 days, the Dec 31 leap-year
      case, refused reservations not counting, and unresolved reservations counting.
- [ ] 3.2 Have `reserve` append and flush, then count including itself. It returns "send", or it
      records `sent: false` with `quota-cap` (count > 15) or `needs-allow-repeat` (an attempt on an
      earlier line that wasn't ok or has no outcome, and no allow-repeat), checked in the order
      `key-blocked`, `quota-cap`, `likely-capped`, `needs-allow-repeat`. Verify with tests for the
      14th to 15th (allowed), the 15th to 16th (refused), allow-repeat still being capped, a first
      attempt not refusing itself, a capped file with an unresolved attempt getting `quota-cap`, and
      the reservation being on disk before "send" is returned. Use a fake sender, with no network.
- [ ] 3.3 Add `lib/ledger/link.mjs`: the manual link is `webUrl(path)` from `lib/urls.mjs`, with
      `path` from the record, else from a new `lib/catalog.mjs` lookup by file name, else the
      product page. Make the `quota-cap` refusal message include the link and say the website
      allows a few tries per file. Verify with tests: a recorded path, a catalog path
      (`PTGRXML/ipg240102.zip` with no record), a non-catalog product's page in lower case, and
      the refusal message.
- [ ] 3.4 Add the 429 rules: `recordOutcome` accepts `quota-429`, `recordBlock` appends a `block`
      record, and `blockState` returns whether the key is blocked and when it lifts (the first Sunday
      00:00 UTC after the latest 429 not followed by an `unblock`). `reserve` refuses with
      `key-blocked` while blocked and `likely-capped` for 429s in two reset weeks, and `quota-429`
      doesn't trigger `needs-allow-repeat`. Verify with injected-clock tests: blocked mid-week, lifted
      at Sunday 00:00 UTC (a 429 at Saturday 23:00 is free at Sunday 00:01), lifted by `unblock`, a
      second-week 429 giving `likely-capped`, `--allow-repeat` lifting it, and a lone 429 needing no
      `--allow-repeat`.
- [ ] 3.5 Have `open` throw `StopError` when `attempts.jsonl` is missing. Verify with a test.
- [ ] 3.6 Write JSDoc for the `lib/ledger.mjs` exports, describing the reserve → send →
      `recordOutcome` contract the download command must follow, including: on any 429, record
      `quota-429` (or `recordBlock`), send nothing more, and exit 2; `key-blocked` and
      `needs-allow-repeat` stop the run at once; `quota-cap` and `likely-capped` skip the file and
      exit 2 at the end; and on SIGINT or SIGTERM, abort the request, delete the partial file,
      record `aborted`, release the lock, and exit 2. Verify the refusal exit rules with a test of
      the refusal results `reserve` returns.
- [ ] 3.7 `npm run check` passes.

## 4. Lock

- [ ] 4.1 Add `lib/ledger/lock.mjs`: exclusive create of `ledger.lock` with
      `{pid, host, runId, startedAt}`, release in `finally` and on SIGINT and SIGTERM. A lock is
      stale only for the same host with a dead pid (`ESRCH`). A takeover renames the stale lock to
      `ledger.lock.stale.<runId>` first, checks the moved file is the holder judged stale (else
      restores it and reports busy), then creates the new lock with `wx`. Verify with tests: a busy
      live lock, a stale lock taken over with a warning, two concurrent takeovers leaving exactly
      one holder, a lock from another host treated as busy, and the lock gone after a thrown error.
- [ ] 4.1a On SIGINT and SIGTERM, abort the in-flight request, delete the partial file, append an
      `aborted` outcome, release the lock, and exit 2. A second signal exits at once. Verify with a
      test using a fake sender that hangs: the outcome is `aborted`, the lock is gone, and a
      second signal leaves an unresolved reservation.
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
- [ ] 5.3 `ledger import <path>` takes the lock and union-merges by `(id, type)` from an
      `attempts.jsonl`. It creates the ledger if missing. Verify with tests that a re-import adds 0,
      that counts never go down, and that importing a reserve plus its outcome into a ledger that
      has only the reserve adds exactly the outcome.
- [ ] 5.4 Detect and import the spike `ledger.json` format, with ids from sha256(file + "\n" +
      at), and `path` from `complete.sourceUrl` when present. Verify with a sanitized fixture of
      31 files, one attempt each: every file has a count of 1, files with a source URL have a
      `path`, and a re-import adds 0.
- [ ] 5.5 Add `ledger unblock`: takes the lock and appends an `unblock` record, or exits 0 with a
      note when the key isn't blocked. Verify with tests for both.
- [ ] 5.6 Document the `ledger` commands (including when to use the manual link, and
      `unblock` and when a 429 is safe to clear), flags,
      exit codes, and the spike import step in README.md. Verify that the documented commands run
      as written against a temp data dir.
- [ ] 5.7 `npm run check` passes.

## Workflow follow-up

- Ryan runs `ledger import` on the real spike `ledger.json` and checks `ledger status` shows 31
  files with a count of 1 each.
- Point `add-file-stores` design.md Open Question 1 at this change and the planned R2 follow-up.
- Propose the R2 ledger follow-up after `add-file-stores`, and check R2's conditional PUT and LIST
  consistency first.
- Adopting a manually downloaded file (from the manual link) belongs with adopting existing files:
  check its size and hash against the listing, record its source as `manual`, and make no ODP
  request. Add it to `add-file-stores` or its own change.
- The `ui/` template is confirmed beyond PTAPPCLM: on 2026-11-14 a signed-out browser got JSON
  with a signed link for a `PTGRXML` file, and a 429 after 8 requests for it.
- Archive after review.

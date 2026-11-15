# Tasks

## 1. CLI entries

The CLI dispatch table, exit codes, `lib/urls.mjs`, and `npm test` come from `add-list-command`.

- [x] 1.1 In `bin/patent-fetch.mjs`, add shared option objects for `--ledger-dir`, `--source`, `--key-label`,
      and `--host`, and widen `Command.options` to allow boolean flags (`--allow-repeat`,
      `--no-ledger`). Verify that `list` tests still pass.
- [x] 1.2 Add nested dispatch and positionals to the `COMMANDS` table: an entry may carry
      `subcommands`, and a command declares its positionals, which turns on `allowPositionals`.
      Verify with CLI tests that `list` is unchanged, a missing or extra positional is a usage error
      (exit 1) that starts with the command, and an unknown subcommand exits 1.
- [x] 1.3 Add `StopError` to `lib/errors.mjs` and have the CLI print it as `patent-fetch: <message>`
      and exit 2. Verify with a test that a thrown `StopError` gives one stderr line and exit 2, and
      that `UsageError` still gives exit 1.
- [x] 1.4 Add `ledger init | status | unlock | unblock` to the table, with help text. A
      `ledger` subcommand with no ledger directory (flag or `PATENT_FETCH_LEDGER_DIR`) is a usage
      error that starts `--ledger-dir:`. Verify with CLI tests: that error, and `--help` listing the
      ledger commands.
- [x] 1.5 `npm run check` passes.

## 2. Records, timestamps, and reading

- [x] 2.1 Add `lib/ledger/records.mjs` with JSDoc typedefs for `reserve` (with `file` and `path`),
      `outcome`, `block` (with `call`), and `unblock` records, a validator, and the key guard that
      refuses a line containing a given key value. The validator requires `at` to match
      `YYYY-MM-DDTHH:mm:ss.sssZ` and be a real date. Verify with unit tests for valid records,
      invalid records, a `path` holding a query string (rejected), a line holding a fake key, and
      timestamps: valid, a `+01:00` offset (rejected), no milliseconds (rejected), `2026-02-30`
      (rejected).
- [x] 2.2 Add `lib/ledger/files.mjs` to read the ledger's directory: every `attempts.*.jsonl`, with
      the host name taken from the file name. Ignore and warn on a torn final fragment in any file, and
      fail with the file and line number on a bad line anywhere else. A file whose name part isn't
      a valid host name (a "conflicted copy") is still read, with a warning naming it. Take the union by
      `(id, type)`, counting a record in two files once, and order by `(at, host name, line)`. Verify
      with fixture files in `test/fixtures/ledger/`: a clean file, a torn final line, a corrupt
      middle line, two hosts whose counts add, the same records in two files counting once, and two
      records with the same `at` ordered by host name.
- [x] 2.3 Add an append, for this host's file only, that writes one line, then `fsync`s. `at` is the
      later of the clock and the file's last `at`. If the file doesn't end in `\n`, it first
      truncates back to the last newline and warns with the fragment's length. Verify with tests:
      the line ends with `\n`, earlier lines are unchanged, other hosts' files are unchanged, an
      append after a torn final line reads back with no corrupt line, and a clock stepped back
      doesn't write an earlier `at`.
- [x] 2.4 `npm run check` passes.

## 3. Switch, counting, cap, and reserve-then-count

- [x] 3.0 In `lib/dates.mjs`, add `yearWindowStart` (the earlier of now minus 365 days and Jan 1
      00:00 UTC), `nextResetAfter` (the first Sunday 00:00 UTC after a time), and `resetWeek`.
      Verify with literal-value tests: mid-year, Dec 31 of a leap year (Jan 1 wins), the exact-start
      boundary, a 429 on Saturday 23:00 (reset at the next Sunday 00:00), and one exactly at Sunday
      00:00 (reset a week later).
- [x] 3.0a Add `lib/ledger/policy.mjs` with `policyFor(source)` and `lib/ledger/policy/uspto.mjs`
      holding the ODP rules: the cap (15), the count window (from 3.0), the reset time (from 3.0),
      what counts as a quota hit (HTTP 429), the manual link (3.5), and the key variable
      (`USPTO_API_KEY`). An unknown source is a usage
      error starting `--source:`. Counting, storage, lock, and host code call the policy and don't
      mention ODP. Verify with tests: `policyFor("uspto")` gives a cap of 15, a 429 is a quota hit
      and a 500 isn't, and an unknown source is a usage error.
- [x] 3.1 Add `lib/ledger/enabled.mjs`: resolve whether the ledger is on and where, from
      `--ledger-dir`, then `PATENT_FETCH_LEDGER_DIR`, with `--no-ledger` winning, and no default
      directory. Add the one-line stderr notice for a run with the ledger off. Verify with tests: off
      by default, on by flag, on by variable, flag beats variable, `--no-ledger` beats both, and the
      notice text appears once, only when off.
- [x] 3.2 Add `lib/ledger/host.mjs`: validate a host name (lowercase letters, digits, hyphens, up
      to 63 characters), suggest one (the saved name, else the sanitized lowercase hostname), and
      save and load it as `patent-fetch/host` under `$XDG_STATE_HOME` or `~/.local/state`, with
      `--host` and `PATENT_FETCH_HOST` overriding it. Verify with tests in a temp state dir: the
      saved name is reused, an override wins, an invalid name (uppercase, over 63 characters) is a
      usage error, no name stops with "run `ledger init`", and nothing is written inside the ledger
      directory.
- [x] 3.3 Add `lib/ledger.mjs` with `openLedger`, `count`, `reserve`, and `recordOutcome`, taking
      an injectable clock. `openLedger` takes the resolved ledger directory, label, and host name.
      Every append runs the key guard with the value of the policy's key variable, when set. `count` uses
      the window from 3.0, excludes `sent: false`, includes unresolved reservations, and reads the
      union from 2.2. Verify with tests for a refused append when `USPTO_API_KEY` holds a
      fake key that a record contains, aging out at 366 days, the Dec 31 leap-year case,
      refused reservations not counting, unresolved reservations counting, and another host's
      attempts adding to the count.
- [x] 3.4 Have `reserve` append and flush, then count including itself. It returns "send", or it
      records `sent: false` with `quota-cap` (count > 15) or `needs-allow-repeat` (a counted
      attempt before this reservation in the union order whose outcome isn't `ok`, or that has no
      outcome, and no allow-repeat), checked in the order `key-blocked`, `quota-cap`, `likely-capped`,
      `needs-allow-repeat`. Verify with tests for the 14th to 15th (allowed), the 15th to 16th
      (refused), allow-repeat still being capped, a first attempt not refusing itself, an earlier
      refused reservation not refusing, a capped file
      with an unresolved attempt getting `quota-cap`, an unresolved attempt from another host
      refusing, and the reservation being on disk before "send" is returned. Use a fake sender, with
      no network.
- [x] 3.5 Add `lib/ledger/link.mjs`, which the USPTO policy's manual link calls: the manual link
      is `webUrl(path)` from `lib/urls.mjs`, with `path` from the record, else from a new lookup
      by file name in `lib/catalog.mjs`, else the product page. Make the `quota-cap` refusal message include the link and say the website
      allows a few tries per file. Verify with tests: a recorded path, a catalog path
      (`PTGRXML/ipg240102.zip` with no record), a non-catalog product's page in lower case, and
      the refusal message.
- [x] 3.6 Add the 429 rules: `recordOutcome` accepts `quota-429`, `recordBlock` appends a `block`
      record, and `blockState` returns whether the key is blocked and when it lifts (the first Sunday
      00:00 UTC after the latest 429 not followed by an `unblock`, across all hosts' files).
      `reserve` refuses with `key-blocked` while blocked and `likely-capped` for in-window 429s in
      two reset weeks, and `quota-429` doesn't trigger `needs-allow-repeat`. The `key-blocked`
      message names the refused file and, for a download's 429, that 429'd file's manual link. Verify with injected-clock tests:
      blocked mid-week, lifted at Sunday 00:00 UTC (a 429 at Saturday 23:00 is free at Sunday
      00:01), lifted by `unblock`, a second-week 429 giving `likely-capped`, `--allow-repeat`
      lifting it, a 429 older than the window not counting toward `likely-capped`, a lone 429
      needing no `--allow-repeat`, a listing `block` message with no link, and a 429 in another
      host's file blocking.
- [x] 3.7 Have `openLedger` throw `StopError` when this host's `attempts.<host>.jsonl` is missing, even
      when other hosts' files exist, naming the path and `ledger init`. Verify with a test.
- [x] 3.8 Write JSDoc for the `lib/ledger.mjs` exports, describing the reserve → send →
      `recordOutcome` contract the download command must follow, including: use the ledger only
      when 3.1 says it's on; any 429 stops the run even when it's off, and when on, record
      `quota-429` (or `recordBlock`), send nothing more, and exit 2; `key-blocked` and
      `needs-allow-repeat` stop the run at once; `quota-cap` and `likely-capped` skip the file and
      exit 2 at the end; and on SIGINT or SIGTERM, abort the request, delete the partial file,
      record `aborted`, release the lock, and exit 2. Verify the refusal exit rules with a test of
      the refusal results `reserve` returns.
- [x] 3.9 `npm run check` passes.

## 4. Lock

- [x] 4.1 Add `lib/ledger/lock.mjs`: exclusive create of `ledger.<host>.lock` with
      `{pid, hostname, runId, startedAt}`, release in `finally` and on SIGINT and SIGTERM. A lock
      is stale only when its hostname is this machine's and the pid is dead (`ESRCH`). A takeover
      renames the stale lock to `ledger.<host>.lock.stale.<runId>` first, checks the moved file
      is the holder judged stale (else restores it and reports busy), then creates the new lock with
      `wx`. Verify with tests: a busy live lock, a stale lock taken over with a warning, two
      concurrent takeovers leaving exactly one holder, a lock naming another hostname treated as
      busy, and the lock gone after a thrown error.
- [x] 4.2 Add `lib/ledger/run.mjs`: `withRun` takes the lock and installs SIGINT and SIGTERM
      handlers, and `attempt({ file, path, send })` does reserve, then `send({ signal })`, then
      `recordOutcome`. On a signal, abort the in-flight request (the sender deletes its partial
      file), append an `aborted` outcome, release the lock, and exit 2. A second signal removes the
      handlers and re-raises itself. Verify in a child process with a fake sender that hangs: the outcome is `aborted`, the lock is gone, and a
      second signal leaves an unresolved reservation.
- [x] 4.3 Add `--on-busy stop|wait` (default `stop`) and `--wait-max` (default `30m`) to
      `ledger unblock`, with a 5 s poll, using an injectable timer in tests. Verify with tests: stop exits 2 naming the holder,
      and wait takes the lock once it's released.
- [x] 4.4 Add `ledger unlock`. Verify with a test that it removes this host's lock and exits 0, and
      exits 0 with a note when there's no lock.
- [x] 4.5 `npm run check` passes.

## 5. Ledger commands

- [x] 5.1 `ledger init` chooses the host name, then creates
      `<ledger-dir>/<source>/<key-label>/attempts.<host>.jsonl` and the directory if needed. On a terminal
      it lists the host names already there and asks (with `node:readline/promises`) to confirm a
      suggestion or enter another, asking again on a taken or invalid name. With no terminal it
      requires `--host` (a usage error starting `--host:`, as is a taken name). It refuses a name that already has a
      file unless that's this machine's saved name, in which case it exits 2 saying the ledger is
      already initialized, and it leaves other hosts' files unchanged. Verify with tests using an
      injected prompt and a temp dir: accepting the suggestion, a second machine whose suggestion is
      taken and who then picks another, a taken name refused, no terminal with and without `--host`, a taken `--host`,
      and re-running `init` on an initialized host.
- [x] 5.2 `ledger status [<product>/<file>] [--json]` reads the union without the lock and prints
      the count, last attempt, unresolved flag, and, for capped and probably capped files, the
      manual link, or one file's records. It runs without a host name, flagging every recent host. It prints each host's last record time and age in days. When the key is
      blocked, it first prints the 429's time and when the block lifts. It flags any other host
      whose last record is under 10 minutes old, and a download run prints the same warning at
      start (injectable clock) and continues. Verify with tests,
      including a capped file's row, a blocked key, no host name, a host whose last record is 9 days old, and
      status while another runner's lock is present.
- [x] 5.3 Add `ledger unblock`: takes the lock and appends an `unblock` record to this host's file,
      or exits 0 with a note when the key isn't blocked. Verify with tests for both, and that a
      block recorded in another host's file is lifted.
- [x] 5.4 Document in docs/ledger.md, with a short pointer in README.md: that the ledger is off by default and how to turn it on
      (`--ledger-dir`, `PATENT_FETCH_LEDGER_DIR`, `--no-ledger`); the `ledger` commands, flags, and
      exit codes; the per-host files and host name; when to use the manual link; `unblock` and when a
      429 is safe to clear; bringing in attempts from elsewhere as a hand-written
      `attempts.<name>.jsonl`; the limit on taking turns across machines (one at a time); and a
      short "Keeping the ledger in sync" section with the two modes from design.md (a shared network
      file service, a git checkout) in a few lines each, with no example repo or script. Verify that
      the documented commands run as written against a temp ledger directory.
- [x] 5.5 `npm run check` passes.

## Workflow follow-up

- Settle `add-file-stores` wording that assumed the ledger is always on (done in that change's
  design and spec: "when the ledger is on").
- Propose the R2 ledger follow-up after `add-file-stores`, and check R2's conditional PUT and LIST
  consistency first.
- Adopting a manually downloaded file (from the manual link) belongs with adopting existing files:
  check its size and hash against the listing, record its source as `manual`, and make no ODP
  request. Add it to `add-file-stores` or its own change.
- Archive after review.

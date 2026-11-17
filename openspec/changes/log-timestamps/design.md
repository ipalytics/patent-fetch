# Design

## Context

Every line a `download` run prints passes through the reporter in `lib/progress.mjs`: `result`
writes a JSON line to stdout, and `warn`, `progress`, and `summary` write `patent-fetch: ` lines to
stderr. The reporter's `clock` is `performance.now()`, a monotonic clock used for durations, so it
can't give wall times. The one stderr line printed outside the reporter is the final error or stop
line. The `.catch` on `main` in `bin/patent-fetch.mjs` prints it, and it can't see the command's
flags. `lib/dates.mjs` already has `nowUtc()`, which returns the ledger's `YYYY-MM-DDTHH:mm:ss.sssZ`
form.

## Goals / Non-Goals

**Goals:**

- One wall clock for both stamps, injectable so tests assert literal lines.
- No change to `lib/` results or to `onResult` callers. Only the CLI's output changes.

**Non-Goals:**

- Changing the monotonic `clock`, or the durations measured with it.

## Decisions

**1. The reporter adds `at` to each result, not the download action.** `createReporter` takes
`now`, a function returning an ISO timestamp, with `nowUtc` as the default. `result` writes
`{ ...result, at: now() }`, so `at` is the last key. `lib/actions/download.mjs` and its tests don't
change.
_Alternative:_ add `at` to the `FileState` object in `lib/`. Every test that asserts a whole result
would need an injected clock, and `onResult` callers gain a field they can stamp themselves.

**2. Stamps on stderr are UTC to the second.** The format is `2026-11-17T21:48:40Z`. Milliseconds
add noise to a log, and UTC with `Z` matches the ledger, sorts as plain text, and never changes with
the time zone. A helper in `lib/dates.mjs` cuts an `at` down to this form, as `compactTimestamp`
already does for another form.
_Alternative:_ local `HH:mm:ss`. That's shorter, but ambiguous across midnight and across machines,
which is exactly when overnight logs get read.

**3. The reporter stamps lines in `line()`, on stderr only.** `createReporter` takes
`timestamps` (default `false`). When it's on, every stderr line that `line()` writes gets
`<stamp> ` in front, dim when stderr has color. The live line is drawn by `draw()`, which doesn't
stamp, so a live line never shows one.

**4. Errors from a stamped run are printed with a stamp.** `main` catches errors thrown by a
command's `run` and prints them with a shared `printError({ err, stamp })`. When the command was
given `--timestamps`, `stamp` is the current time. Errors raised before `run`, such as usage and
parse errors, still go through the `.catch` on `main`, unstamped, through the same helper. Exit
codes don't change.
_Alternative:_ have the download command catch its own errors and print them through the reporter.
That duplicates the exit-code mapping that lives in `main`.

**5. A flag, not automatic for non-terminals.** See proposal.md, "Out of scope." `pf_night` adds
`--timestamps` itself.

## Quota

No request is added, repeated, or reordered.

## Risks / Trade-offs

- [A tool parses whole result lines] → `at` is a new key at the end. Readers that go by key are
  unaffected, and the help text and docs show the new shape.
- [A stderr line printed outside the reporter misses its stamp] → Only the final error line prints
  outside the reporter today. A CLI test checks that every stderr line of a `--timestamps` run is
  stamped.

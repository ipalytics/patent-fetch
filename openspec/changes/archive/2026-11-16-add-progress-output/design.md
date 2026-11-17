# Design

## Context

`download()` in `lib/actions/download.mjs` takes `warn` and `onResult` callbacks, and the CLI
(`bin/patent-fetch.mjs`) turns them into stderr and stdout lines. The quiet stretches are in
`fetchListing` / `listingPage` (`lib/odp.mjs`), the body loop in `save` (`lib/odp.mjs`, which
already counts each chunk for the stall timer), `checkFull` and `hashFile` when adopting, and the
`--on-busy wait` loop in `acquireLock` (`lib/ledger/lock.mjs`). The run already has an injected
millisecond `clock`. `lib/` has no console calls, and that stays true.

## Goals / Non-Goals

**Goals:**

- One place that decides wording, levels, and terminal handling.
- `lib/` reports facts, testable without parsing text.
- Existing tests pass without passing a progress callback.

**Non-Goals:**

- Progress for anything but `download`.
- Restyling `warn` lines or stop messages.

## Decisions

### 1. Typed events from `lib/`, text in the reporter

`download()` takes an optional `progress: (event: ProgressEvent) => void` (default no-op) and passes
it to `fetchListing`, `odp.download`, and `acquireLock`. Events:

| Event            | Fields                                  | Level                               |
| ---------------- | --------------------------------------- | ----------------------------------- |
| `run-start`      | `files`, `from`, `to` (first/last date) | default                             |
| `listing-start`  | `product`                               | default                             |
| `listing-page`   | `product`, `offset`, `files`            | verbose                             |
| `listing-retry`  | `product`, `failure`, `waitMs`          | default                             |
| `listing-done`   | `product`, `files`, `pages`, `ms`       | default                             |
| `gap`            | `call` (`download` \| `listing`), `ms`  | verbose                             |
| `lock-busy`      | `holder`, `waitedMs`, `waitMaxMs`       | default on the first, verbose after |
| `download-start` | `file`, `size`                          | default                             |
| `download-bytes` | `file`, `bytes`, `size`                 | live line / 30 s lines              |
| `download-check` | `file`                                  | default                             |
| `download-end`   | `file`                                  | clears it from the live line        |
| `download-done`  | `file`, `bytes`                         | default                             |
| `adopt-check`    | `file`, `size`                          | default                             |

`download-end` comes from `odp.download`'s `finally`, so every way a download ends, including an
error, a stall, or an abort, takes it off the live line. A download's time and speed are measured
by the reporter, from `download-start` to `download-check`, so the zip check, store move, and
record write don't slow the reported speed. Elsewhere, `lib/` measures `ms` with its injected clock, so tests get exact values. The reporter decides
levels, so `lib/` doesn't know about `--quiet`.

_Alternative:_ `lib/` emits finished strings with a level. Rejected: the live line needs numbers,
tests would match on wording, and the wording would spread across four modules.

### 2. A reporter module that owns both streams

`lib/progress.mjs` exports `createReporter({ out, err, level, clock })`, where `out` and `err` are
writable-like objects (`write`, `isTTY`, `columns`). It returns `{ progress, warn, result, summary }`.
It writes to the streams it's given and never touches `console` or `process`, so it stays lint-clean
and unit-testable with fake streams. It also exports `formatBytes` and `formatDuration`.

The `download` command builds one reporter and passes `reporter.warn` as `warn` and
`reporter.result` for each JSON line. Every write goes through it, so it can clear the live line
before any other line and redraw it after. That includes the stop controller's "finishing" line,
which arrives through `warn`. Other commands keep the plain `warn`.

_Alternative:_ the reporter in `bin/`. Rejected: `bin/` modules are entry points, and the reporter
needs unit tests with fake streams and a fake clock.

### 3. Live line versus 30 s lines

- `err.isTTY` and level not quiet: one line, `\r\x1b[2K` then the text, redrawn at most every
  250 ms. It lists each download in flight (`ipg250107.zip 34% 412 MB/1.21 GB 13.7 MB/s`), joined
  by `·` and cut to `err.columns` (80 if unknown), because a wrapped line can't be cleared with
  `\r`. With `uspto` that's always one file. With `add-source-pacing`'s concurrency it's several,
  with no further change here.
- Not a TTY: per file in flight, a line each time 30 s passes since its start or its last line:
  `patent-fetch: ipg250107.zip: 412 MB of 1.21 GB (34%), 13.7 MB/s`.

Speed is the average since the download's first byte. A rolling window is smoother but more
code, and the average is honest for a long transfer.

### 4. Formats

- Bytes: decimal units with 3 significant digits: `512 B`, `950 kB`, `412 MB`, `1.21 GB`. ODP
  sizes are byte counts, and these match what a browser shows for the same file.
- Durations: `4.2s` under 10 s, `18s` under a minute, `1m28s` under an hour, else `2h03m`.
- Lines (default level):
  - `patent-fetch: 53 files in range, 2025-01-07 to 2025-12-30`
  - `patent-fetch: PTGRXML listing: fetching`
  - `patent-fetch: PTGRXML listing: 1312 files in 14 pages, 18s`
  - `patent-fetch: PTGRXML listing: HTTP 503; retrying in 5s`
  - `patent-fetch: ipg250107.zip: downloading 1.21 GB`
  - `patent-fetch: ipg250107.zip: checking the zip`
  - `patent-fetch: ipg250107.zip: downloaded 1.21 GB in 1m28s, 13.8 MB/s`
  - `patent-fetch: ipg250107.zip: checking a saved file (1.21 GB)`
  - `patent-fetch: ledger is busy: <holder>; waiting up to 30m`
- Verbose adds `PTGRXML listing: page at offset 200, 100 files`, `waiting 4.2s before the next
  download`, and `ledger still busy after 2m of 30m`.
- Summary: `summarize(states)` plus ` in <duration>`, timed by the reporter from its creation.

### 5. Flags

`-q, --quiet` and `-v, --verbose` on `download` only, checked in the action so the usage error
starts `--quiet:` like other flag errors. Quiet drops every progress event. It keeps warnings, stop
messages, and the summary.

## Risks / Trade-offs

- [A callback per body chunk, about 16,000 for a 1 GB file] → One function call and two number
  updates per chunk. The reporter throttles drawing, not `lib/`.
- [A warning written straight to `process.stderr` would land in the live line] → All download-run
  output goes through the reporter, and a test checks the "finishing" line on a fake TTY.
- [Third Ctrl-C kills the process with the live line drawn] → The shell prompt starts after a
  partial line. That's acceptable for a hard exit.
- [Terminal resized mid-run] → `columns` is read at each redraw.

Quota: no request is added, repeated, or moved. Events report on calls already made.

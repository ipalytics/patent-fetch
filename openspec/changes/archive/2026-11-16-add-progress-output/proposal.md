# Proposal: Progress and timing on stderr for download runs

## Why

A download run is silent until a file resolves. Fetching a product's listing (100 entries a page,
pages at least 1 s apart), downloading a large zip, and verifying a saved file can each take
minutes with no output, so a slow run looks hung. There's also no record of how long a run took
without wrapping it in `time`.

## What Changes

- **Progress lines on stderr** for `download` and `download --check`: the files in range at the
  start, each listing fetch starting and finishing, each download starting with its size and
  finishing with its time and speed, verifying a held-but-unrecorded file, and waits for a listing
  retry or a busy ledger lock.
- **A live line on a terminal.** When stderr is a TTY, a download's bytes, percent, and speed
  update on one line in place. Otherwise a plain line is printed every 30 s per download, so logs
  stay readable.
- **Timing.** Each finished download and listing reports its elapsed time, and the summary line
  ends with the run's total time: `2 downloaded, 50 held in 4m12s`.
- **`-q, --quiet`** prints only warnings, errors, and the summary, which is today's output plus the
  run time. **`-v, --verbose`** adds each listing page, each pacing wait, and each lock poll.
  Passing both is a usage error.
- Stdout is unchanged: still one JSON line per file.
- Docs: `docs/downloads.md` and the `download` help.

Quota: nothing here sends, repeats, or reorders a request. Progress reports on requests already
made.

## Out of scope

- Progress for `list` and `ledger` commands, which are quick and local.
- A general `--log-level` flag, log files, timestamps on every line, or JSON-formatted progress.
- Colors, spinners, or a progress-bar dependency.
- An ETA for the whole run. Per-download percent and speed are enough for now.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `file-download`: adds progress lines, the terminal live line, and the `--quiet` and `--verbose`
  flags. The per-file results summary gains the run's total time.
- `cli`: the output streams requirement names progress as stderr output.

## Impact

- Code: a progress reporter in `bin/` (formatting, TTY line, throttling, levels); a `progress`
  callback threaded through `lib/actions/download.mjs`, `lib/odp.mjs` (listing pages, retries,
  download bytes), and `lib/ledger/lock.mjs` (lock waits). `lib/` stays free of console and TTY code.
- Works with `add-source-pacing` in either order: with several downloads in flight, the live line
  lists each one, and non-terminal output stays per file.
- No new dependencies.

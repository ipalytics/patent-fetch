# Proposal: Timestamps in run output

## Why

Unattended runs send stdout to a `.jsonl` file and stderr to a `.log` file, and neither records when
anything happened. To estimate a run's finish time, or to find when a stall began, we had to read
modification times off the stored files.

## What Changes

- Each per-file JSON line on stdout gains `at`, the UTC time the file resolved, in the ledger's form
  (`2026-11-17T21:48:40.123Z`). It's additive, so tools that read lines by key keep working.
- `download` takes `--timestamps`, which starts every stderr line of the run with the UTC time to the
  second: `2026-11-17T21:48:40Z patent-fetch: ipg180628.zip: downloading 139 MB`. That covers
  progress lines, warnings, the summary, and the final error or stop line. Without the flag, stderr
  is unchanged.
- The live line on a terminal is never stamped, because it's rewritten in place.
- `docs/downloads.md` and the help text cover both.

Quota: nothing here sends, repeats, or reorders a request.

## Out of scope

- Stamping stderr automatically when it isn't a terminal. A flag keeps output unchanged for anyone
  already piping it.
- Timestamps for `list`, `ledger`, or any command other than `download`.
- Local time zones and per-line durations.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `file-download`: per-file results gain `at`. A new requirement covers `--timestamps` on stderr.

## Impact

- `lib/progress.mjs`: the reporter adds `at` to each result and, when asked, stamps each stderr line.
- `lib/dates.mjs`: a helper for the to-the-second stamp.
- `bin/patent-fetch.mjs`: the `--timestamps` flag and help text, and a stamp on the final error
  line of a `download` run.
- Tests: `test/progress.test.mjs`, `test/cli.test.mjs`, and every test that asserts a whole result
  line.
- `docs/downloads.md`.

# Proposal: Progress while a download gets no data

## Why

Download progress updates only when data arrives. A download waiting on a response, or one whose
data stops, prints nothing more to a log, and the live line freezes with its last speed, until data
resumes or `--stall-timeout` stops the run. At the default 60 s that's a short silence, but a raised
timeout makes it long, and a frozen speed is misleading.

## What Changes

- Progress keeps time on its own while a download is in flight, not only when data arrives.
- After 5 s with no data, the live line shows `no data for 12s` for that download in place of its
  speed.
- When stderr isn't a terminal, the 30 s line still prints with no new data, and says how long it's
  been: `ipg250107.zip: 412 MB of 1.21 GB (34%), no data for 35s`.
- The same covers the wait for a first response, before any bytes arrive.
- `docs/downloads.md` drops the note that a quiet download shows no change.

Quota: nothing here sends, repeats, or reorders a request.

## Out of scope

- Changing `--stall-timeout` or what happens when it fires.
- Silence outside downloads, such as a slow listing page. Listing pages already time out after
  120 s and retry once with a line.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `file-download`: "Download progress over time" and "Live line on a terminal" report time with no
  data.

## Impact

- Code: `lib/progress.mjs` (an injectable ticker, the no-data text) and `bin/patent-fetch.mjs`
  (stop the ticker with `close()`).
- No new dependencies.

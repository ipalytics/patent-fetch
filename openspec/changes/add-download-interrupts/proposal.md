# Proposal: Stop a download run cleanly, and catch stalled downloads

## Why

A full pull is about 4,000 files and 12 hours, run in stages. Today the only way to stop is Ctrl-C,
which aborts the file in flight. That wastes its bytes and spends one of its 20 yearly downloads, and
the next run needs `--allow-repeat`. A download whose connection dies, such as after the laptop
sleeps, has no timeout and can hang until someone notices.

## What Changes

- **Graceful stop.** The first Ctrl-C (SIGINT) finishes the downloads in flight, starts no new
  file, then stops the run with exit 2. A second Ctrl-C aborts them, as the first one does today. A
  third exits at once.
- **SIGTERM aborts the downloads in flight at once**, as today, recording `aborted` with the ledger
  on.
- **No assumption of one download at a time.** Today a run has one download in flight, but every
  stop applies to all of them, so `add-source-pacing` can add concurrency without changing these
  requirements.
- **Stall timeout.** A download that gets no data for `--stall-timeout` (default `60s`) is
  abandoned: its `.part` is deleted, the run stops with exit 2, and with the ledger on the outcome is
  a new result, `stalled`. Like `aborted`, the next try needs `--allow-repeat`.
- **Docs:** how to stop a run, when to use each kind of stop, what to do after each, and how to keep
  a long run going (sleep, `caffeinate`, one year per run) in `docs/downloads.md`, with a pointer
  from the README. `docs/ledger.md` gains `stalled`.

Quota: a graceful stop spends nothing extra and saves the attempt Ctrl-C costs today. A stall spends
the one attempt it was already making. Nothing here adds or repeats a request.

## Out of scope

- Automatic retry after a stall. It would spend another download, so it stays a manual
  `--allow-repeat`.
- Resuming a partial file with `Range`. Each resume needs a new signed URL, which is a new attempt.
- Parallel downloads. ODP allows one API call per key at a time.
- Signals other than SIGINT and SIGTERM, such as SIGHUP when the terminal closes.
- Signal handling for `download --check`, which sends no download.
- A timeout on listing calls, which already have one.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `file-download`: the ledger-off interrupt requirement becomes one stop requirement for every run
  (graceful first SIGINT, abort on the second or on SIGTERM, exit on the third), and a stall
  timeout with its `--stall-timeout` flag is added.
- `download-ledger`: "Interrupted downloads" records `aborted` only for an abort, not a graceful
  stop, and a stalled download is recorded as `stalled`.

## Impact

- Code: `lib/actions/download.mjs` (stop stages, run loop), `lib/ledger/run.mjs` (signal handling
  moves to one shared place), `lib/odp.mjs` (stall timer on both request legs), `lib/ledger/records.mjs`
  (`stalled` result), `bin/patent-fetch.mjs` (flag and help).
- Ledger files: a `stalled` line is valid only to this version. An older patent-fetch reading a
  synced ledger with one stops with exit 2 on it as a corrupt line, so update every host first.
- Docs: `docs/downloads.md`, `docs/ledger.md`, `README.md`.
- No new dependencies.

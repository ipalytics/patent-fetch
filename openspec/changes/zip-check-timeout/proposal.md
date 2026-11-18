# Proposal

## Why

The full zip test can hang forever, and nothing times it out. In a real overnight run, after 1,350
good downloads, the check on a complete, valid 46 MB file never finished. The process sat for 7.5
hours at 0% CPU, with the ledger holding a reservation and no outcome. A second Ctrl-C didn't end
it either; only the third, which exits at once, did. `--stall-timeout` covers only the network
part, so a long unattended run can freeze with no way to stop it cleanly.

## What Changes

- The full zip test gets a no-progress timeout, using `--stall-timeout` (default `60s`). It fires
  when no data is read for that long. A slow but moving check is never cut off.
- After a download, a stalled check works like a stalled download: the `.part` is deleted, the
  run stops with exit 2 and names the file and the check, and with the ledger on the outcome is
  `stalled`, so the next try needs `--allow-repeat`.
- A stalled check of a file found in the store (adoption) stops the run with exit 2, leaves the
  file in place with no record, and reports nothing for that file. It writes nothing to the
  ledger, since adoption sends no request.
- Adoption's sha256 hash of the saved file reads the whole file again, so it gets the same timeout
  and the same stop. Its message says hashing stalled.
- A read error during the zip test (EIO, EMFILE, and so on) no longer counts as a damaged zip. Only
  bad compressed data does. A read error stops the run as an unexpected error, so a good file is
  never flagged `bad` or recorded `rejected` because its reader failed.
- A second Ctrl-C or a SIGTERM ends a zip check at once, even when the check doesn't respond, so
  the abort stage deletes the `.part` and records `aborted` as specified.

Out of scope: finding the root cause of the hang (it hasn't been reproduced, so the timeout is the
fix), a separate flag for the check's timeout, retrying a stalled check, and the cheap structure
probe of held files.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `file-download`: the stall timeout also covers the full zip test, after a download and on
  adoption, and the hash taken on adoption; a second SIGINT or a SIGTERM ends a zip check; a read
  error during the zip test of a fetched file stops the run instead of rejecting it.
- `file-stores`: a read error while checking a saved file stops the run instead of flagging the file
  `bad`.
- `download-ledger`: a stalled zip check after a download is recorded `stalled`.

## Impact

- `lib/stall.mjs` (the stall watch, and a helper that runs watched reads and ends them on a stall
  or abort), `lib/zip.mjs` (`checkFull` takes a stall time and ends on its own when the check
  stalls or the signal aborts; only zlib errors mean damage), `lib/store/disk.mjs` (`hashFile`
  takes a signal and a stall time), `lib/odp.mjs` (a stalled check becomes `stalled`), and `lib/actions/download.mjs`
  (the adoption check gets the stall time and the abort signal, and the stop message names the
  check).
- `docs/downloads.md`: the stall row and the stopping section.
- No new dependencies. No new requests: a stalled check spends no quota beyond the download it
  checks.

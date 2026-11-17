# Design

## Context

`checkFull` in `lib/zip.mjs` reads each entry with
`pipeline(createReadStream, createInflateRaw, sink, { signal })`. It runs in two places:

- `lib/odp.mjs` calls it after a download, with the caller's abort signal. The download's stall
  watch is stopped just before, so nothing times the check.
- `lib/actions/download.mjs` calls it when adopting a saved file, with the first-SIGINT signal.

In the hang we saw, every thread was idle, no fs request was pending, and the `.part` was still open
for reading. The abort signal fired on the second Ctrl-C, but `pipeline` never settled, so passing a
signal to `pipeline` isn't enough. The hang didn't reproduce: the same check passed 400 times in a
row on a copy of that file.

## Goals / Non-Goals

**Goals:**

- A zip check always ends within about `--stall-timeout` of its last read, and promptly on an
  abort, whatever state its streams are in.
- Reuse the download's stall outcome and messages, so the ledger, `--allow-repeat`, and the docs
  need no new concepts.

**Non-Goals:**

- Finding why the stream stalled. If it shows up again, the stop message and the ledger detail
  make it easy to spot.
- Timing `checkStructure`, the held-file probe. It reads a few small blocks and has never hung.

## Decisions

**1. The check ends itself, rather than trusting `pipeline` to honor its signal.** `checkFull`
takes `stallMs` and races the work against a promise that rejects when either an idle timer fires
or the caller's signal aborts. Each chunk read restarts the timer, and so does the start of each
entry. When the race is lost, the check destroys the entry's read and inflate streams, best effort,
and settles at once without waiting for them to close.
_Alternative:_ keep `pipeline`'s `signal` and add a timer that aborts it. That's what failed live,
so it can't be the fix by itself.

**2. One stall watch, shared.** Move `stallWatch` out of `lib/odp.mjs` into a small module, and
use it in both places. Its timer stays ref'd while armed. If a stuck check holds no other handle,
an unref'd timer would let the event loop empty, and the CLI would exit 0 with nothing done.
`stop()` clears it on every way out, so it never outlives the work.

**3. A stalled check is a `stalled` outcome, with `detail.stage: "check"`.** The existing rule that
any outcome other than verified success needs `--allow-repeat` already covers it, and status and
docs already explain `stalled`. The detail separates it from a network stall in the ledger, and the
stop message says `zip check stalled, with no data read for 60s`.
_Alternative:_ a new result such as `check-stalled`. That adds a ledger result, a docs row, and a
`--allow-repeat` case for the same handling.

**4. A stalled check isn't `bad`.** The bytes are probably fine; the reader is what failed. After a
download the `.part` is deleted, as for every non-`ok` outcome, and the next run downloads again
with `--allow-repeat`. On adoption the saved file stays in place with no record and the run stops,
so the next run checks it again with no request.

**5. Test seams.** `checkFull` takes an optional read-stream factory, defaulting to
`createReadStream`. `download` in `lib/odp.mjs` and the download action take an optional `check`
function, defaulting to `checkFull`, in the same way they already take `sleep` and `signals`. The
signal test's child fixture passes a check that never reads, to prove a SIGTERM ends the run.

**Considered and dropped:** opening the `.part` with a fresh handle only after the write stream has
fully closed. `save` already awaits its pipeline, and nothing we saw points at an overlap with the
write. It would add code without a test that can show it matters.

## Quota

No new request. A stalled check comes after a download that was already counted. Its `stalled`
outcome needs `--allow-repeat` before the next download, which counts as one attempt like any
other and stays under the cap of 15. Adoption sends no request, so a stalled adoption costs
nothing.

## Risks / Trade-offs

- [A slow disk is read as a stall] → The timer counts any read, so only a full `--stall-timeout`
  (60 s by default) with no data trips it. A disk that slow is worth stopping for.
- [An abandoned stream stays open until exit] → Streams are destroyed best effort, and the run
  stops right after, so a stuck one only lives until the process exits. A test checks that the
  CLI exits 2 after a stalled check, with no hard exit.
- [The hang comes back with a cause we don't understand] → The run stops cleanly with a clear
  message instead of freezing, and resuming costs one attempt.

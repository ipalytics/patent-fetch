# Design

## Context

Signals are handled in two places today. With the ledger on, `withRun` in `lib/ledger/run.mjs`
aborts the attempt in flight on the first SIGINT or SIGTERM, records `aborted`, and re-raises on
the second. With the ledger off, `withInterrupts` in `lib/actions/download.mjs` does the same
without records. The download fetch (`lib/odp.mjs`, `fetchAndCheck`) passes one `signal` to both
legs and to the body pipeline, with no timer. Listing calls already have their own timeout.

## Goals / Non-Goals

**Goals:**

- One place that turns signals into stop stages, used by runs with the ledger on or off.
- A stall is told apart from an abort everywhere: the ledger result, the stop message, the docs.

**Non-Goals:**

- Changing pacing, checks, or what counts as an attempt.
- A progress display. The per-file lines stay as they are.

## Decisions

### 1. Three stop stages in one module

A new `lib/stop.mjs` exposes a stop controller with two signals: `stopping` (first SIGINT) and
`abort` (second SIGINT or any SIGTERM). A signal after `abort` removes the handlers and re-raises
itself. `withRun` and the ledger-off path both take this controller instead of installing their own
handlers. It tracks its downloads in a set, not a single slot, so the stages hold if a later change
allows several at once. The run loop checks `stopping` before each file and after the pacing wait.
A download's `send` gets only `abort`, so a first SIGINT never touches it. Listing calls and the
pacing wait get `stopping`.

_Alternative:_ add a stage to each of the two handlers. Rejected: the stage logic, coalescing, and
messages would be written twice.

### 2. SIGTERM aborts; only SIGINT is graceful

SIGTERM comes from `kill`, shutdown, and process managers, which expect a prompt exit and may follow
with SIGKILL. Finishing a 200 MB file takes 20 s or more at 10 MB/s, and a SIGKILL partway through
leaves an unresolved attempt. For a graceful stop from another shell, the docs give
`kill -INT <pid>`.

_Alternative:_ SIGTERM graceful too. Rejected for the reason above.

### 3. Coalesce SIGINTs within 1 s

A Ctrl-C goes to the whole foreground process group. A wrapper in that group that also forwards
signals can deliver one keypress twice, which would skip the graceful stage. Downloads run under
`op run`, which does this: under `op run`, one Ctrl-C reached the child as two SIGINTs 0.4 ms
apart (checked 2026-11-15). So a SIGINT within 1 s
of the last one counts as the same one. A real second press comes later than that. SIGTERM isn't
coalesced. The code carries a comment saying why, naming `op run`, so the rule isn't removed as
needless.

_Alternative:_ no coalescing. Rejected whatever the check shows: coalescing costs a few lines, and
any wrapper may forward signals.

### 4. A graceful stop exits 2

The CLI's codes are 0, 1, and 2, and 2 means "stopped, not complete". A loop such as
`patent-fetch download --year $y || break` then stops too. The message names the files that
finished after the signal: `stopped by SIGINT after finishing ipg240102.zip; run again to
continue`, with a comma-separated list when there are several. A stop during the last file in range
still exits 2, so the loop stops, and its message ends `nothing left in range` instead.

_Alternative:_ 130, the shell convention for SIGINT. Rejected: outside the CLI's codes.

### 5. Stall timer: one idle timer per download

`fetchAndCheck` gets a `stallMs`. It starts a timer before the API request and resets it when
response headers arrive, on the redirect, and on each body chunk (in the existing `tap`). When the
timer fires, it aborts a per-download controller combined with `abort` through `AbortSignal.any`.
The catch block checks which one fired: the stall gives `{ result: "stalled", detail: { leg, bytes,
stallMs } }`. An `abort` still throws, as today. The `.part` is deleted on either path, as today.

Node timers run on a monotonic clock. On macOS that clock doesn't advance while the machine sleeps
(`inferred`), so after a wake the timer fires within `stallMs` of waking, not at once. Either way,
a dead connection doesn't hang the run.

`--stall-timeout` is capped at 24h: Node fires a timer longer than about 24.8 days after 1 ms.

_Alternative:_ `AbortSignal.timeout` on each `fetch`. Rejected: it caps the whole request, and a
400 MB file at a slow but steady rate would fail.

### 6. `stalled` is its own ledger result

`SENT_RESULTS` gains `stalled`. `ledger status`, the stop message, and the docs can then say what
happened and what to do. Since it isn't a verified success or `quota-429`, the existing
`--allow-repeat` rule covers it with no change.

_Alternative:_ `http-error` with `detail.reason: "stalled"`, which older versions read fine.
Rejected: a stall isn't an HTTP error, and no older version reads this ledger.

### 7. Default 60 s

Measured transfers run at 9-12 MB/s and the API leg answers in about 1 s, so 60 s of silence is
far outside normal. A shorter value risks stopping the run on a brief network hiccup, which costs
an attempt and a manual rerun.

## Quota

| Event                            | Requests sent               | Counted                                                               |
| -------------------------------- | --------------------------- | --------------------------------------------------------------------- |
| First SIGINT, download in flight | None new; downloads finish  | The attempts already reserved, each ending `ok` (or as it ends)       |
| First SIGINT, listing in flight  | The listing call is aborted | Metadata quota only, as before; no download                           |
| Second SIGINT or SIGTERM         | None new                    | Each attempt in flight, as `aborted`                                  |
| Stall                            | None new                    | The attempt in flight, as `stalled`. A retry is a new attempt, manual |

Nothing adds or repeats a request. The cap and `--allow-repeat` rules are unchanged.

## Risks / Trade-offs

- [The 1 s coalescing swallows a quick double Ctrl-C meant to abort] → The message after the first
  says to press again, and a third press still exits at once.
- [A graceful stop on a slow file takes a while] → The message names the files. A second Ctrl-C
  aborts them.
- [The stall timer fires on a long but healthy silence, such as a slow CDN start] → `--stall-timeout`
  raises it. The attempt counts, so it shows in `ledger status`.

## Migration Plan

None. Ship docs and code together. To roll back, fix any `stalled` line in the ledger by hand.

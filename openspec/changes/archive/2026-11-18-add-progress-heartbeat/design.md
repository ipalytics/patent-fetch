# Design

## Context

The reporter in `lib/progress.mjs` draws the live line and the 30 s lines only from
`download-bytes` events. It has an injected `clock` but no timer. `close()` runs however a
download run ends.

## Decisions

### 1. An injectable ticker in the reporter

`createReporter` takes `every?: (ms: number, fn: () => void) => () => void`, defaulting to
`setInterval` with `unref()`, returning a cancel. The reporter starts one 1 s ticker when the first
download starts, and cancels it when none is in flight and in `close()`. Each tick runs the same
check as a `download-bytes` event: redraw the live line, or print any 30 s line that's due.

Tests pass a fake `every` that collects `fn`, and call it after moving the fake clock, so no real
time passes.

_Alternative:_ a `waiting` event from `lib/odp.mjs`'s stall timer. Rejected: the reporter already
knows when the last byte came. `lib/` would need its own timer just to report silence.

_Alternative:_ a timer in `bin/`. Rejected: the 30 s and redraw rules live in the reporter.

### 2. No-data text

Each flight keeps `lastDataAt`, set at its start and on each `download-bytes`. With
`now - lastDataAt >= 5000`, the speed is replaced by `no data for <duration>`. 5 s keeps a
normal pause between chunks from flickering the text.

### 3. Unref'd

An unref'd timer can't keep the process alive after a run, even if a cancel is missed.

## Risks / Trade-offs

- [A tick after the run ended writes a stray line] → `close()` cancels the ticker, and a tick with
  no flight in progress writes nothing.

Quota: no request is added, repeated, or moved.

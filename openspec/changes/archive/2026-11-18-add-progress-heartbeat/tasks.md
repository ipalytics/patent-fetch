# Tasks

## 1. Ticker and no-data text

- [x] 1.1 Add the `every` option, the 1 s ticker, `lastDataAt`, and the `no data for` text to
      `createReporter` (design §1–2), cancelled when no download is in flight and in `close()`.
      Unit-test in `test/progress.test.mjs` with a fake `every` and clock: the "Data stops"
      scenario on a non-TTY, `no data for 12s` on the live line, the ticker cancelled after the
      last `download-end` and in `close()`, and a tick after `close()` writing nothing. Existing
      reporter tests pass unchanged.
- [x] 1.2 Remove the note in `docs/downloads.md` that a quiet download shows no change, and
      describe the `no data for` text in its place.
- [ ] 1.3 `npm run check` passes.

## Workflow follow-up

- Watch one real download on a terminal, and archive after review.

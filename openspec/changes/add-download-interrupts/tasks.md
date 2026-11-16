# Tasks

## 1. Stop stages

- [ ] 1.1 Check how `op run` delivers Ctrl-C (design §3). Write a throwaway script in the scratchpad
      that logs each SIGINT with a timestamp. Ask the user to run it as
      `op run --env-file tmp-patent-fetch.env -- node <script>` and press Ctrl-C once. Record in
      design.md §3 whether the child got one SIGINT or two, and the gap between them. Coalescing
      stays either way.
- [ ] 1.2 Add `lib/stop.mjs`: a stop controller with `stopping` and `abort` signals. The first SIGINT
      sets `stopping`, a second (over 1 s later) or any SIGTERM sets `abort`, and a signal after that
      removes the handlers and re-raises. Comment the 1 s coalescing with why: one Ctrl-C can reach
      the process twice under a wrapper such as `op run`, citing what 1.1 found. Unit-test the stage
      moves, 1 s coalescing, and handler removal in `test/stop.test.mjs`, with a fake clock and fake
      signal source and no real signals.
- [ ] 1.3 Move `withRun` (`lib/ledger/run.mjs`) and the ledger-off path (`withInterrupts` in
      `lib/actions/download.mjs`) onto the controller. `send` gets only `abort`. Listing calls and
      the pacing wait get `stopping`, so the wait ends early: `sleep` takes a signal. The loop checks
      `stopping` before each file and after the wait. Print the "finishing <files>, then stopping;
      Ctrl-C again aborts them" line on the first SIGINT, and the stop message at the end (design
      §4). Keep the controller free of any one-download assumption: the abort stage aborts every
      attempt registered with it.
      Verify that the existing signal tests still pass once updated to send two SIGINTs.
- [ ] 1.4 Extend `fakeOdp` in `test/helpers.mjs` with a signed body that waits for the test to
      release it. Add child-process tests to `test/download-signals.test.mjs` and
      `test/ledger-lock.test.mjs` for every scenario in "Graceful stop on the first SIGINT", "Abort
      on a second SIGINT or on SIGTERM", "Exit at once on the last signal", and the modified
      "Interrupted downloads". Check that the tests pass.
- [ ] 1.5 `npm run check` passes.

## 2. Stall timeout

- [ ] 2.1 Add `stalled` to `SENT_RESULTS` in `lib/ledger/records.mjs`. Verify that
      `test/ledger-records.test.mjs` accepts a `stalled` outcome and that a `stalled` attempt is
      refused with `needs-allow-repeat` without the flag.
- [ ] 2.2 Add the stall timer to `fetchAndCheck` in `lib/odp.mjs` (design §5): one idle timer over
      both legs, reset on headers and on each body chunk, giving `{ result: "stalled", detail: {
      leg, bytes, stallMs } }` and deleting the `.part`. Test it in `test/odp.test.mjs` with
      `hang: true` bodies and a short timeout, both for a stall on the API leg and for one mid-body.
      Also test that a body with gaps shorter than the timeout completes.
- [ ] 2.3 Add `--stall-timeout <time>` (default `60s`, more than 0) to `download` in
      `bin/patent-fetch.mjs` and its help, parsed with `parseDuration`. Verify the "Bad value"
      scenario in `test/cli.test.mjs`.
- [ ] 2.4 Stop the run on `stalled` with a message naming the file, the stall, and
      `--allow-repeat`. Test it with the ledger on and off in `test/download.test.mjs`, covering the
      "Body stops mid-transfer" and "Stall recorded" scenarios.
- [ ] 2.5 `docs/ledger.md`: add `stalled` to the outcome results table. Update the "States" and
      "Refusals" text where it lists results that need `--allow-repeat`.
- [ ] 2.6 `npm run check` passes.

## 3. How and when to stop: docs

- [ ] 3.1 In `docs/downloads.md`, add a "Stopping and resuming a run" section. It covers the ways to
      stop (one Ctrl-C, two, three, SIGTERM, `kill -INT <pid>`) in a table, with what each does to
      the file in flight, its quota cost, and what the next run needs, recommending one Ctrl-C as
      the normal stop. It says what happens when the laptop sleeps or the network drops: the stall
      timeout, then `--allow-repeat` for that file. It shows how to keep a long run going as a
      copyable example: plug in, keep the lid open, `caffeinate -is` (`-s` works only on AC power),
      and a loop of one year per run with `|| break`. And it says how to resume: just rerun. Held
      files are checked, not fetched, and `ledger status <file>` shows what happened to a file that
      stopped.
- [ ] 3.2 Update the "What you see, and what to do" table in `docs/downloads.md`: replace the
      "Interrupted" row with rows for a graceful stop, an abort, and a stall.
- [ ] 3.3 README `download` section: one line on stopping with Ctrl-C, linking to the new section.
- [ ] 3.4 Check every command in the new docs against `patent-fetch download --help`, and that
      `npm run check` passes.

## Workflow follow-up

- Archive the change after review: `/opsx:archive`.

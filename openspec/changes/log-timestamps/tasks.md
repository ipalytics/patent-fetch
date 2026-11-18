# Tasks

## 1. `at` on each result

- [ ] 1.1 In `lib/dates.mjs`, add a helper that cuts a `YYYY-MM-DDTHH:mm:ss.sssZ` timestamp to
      `YYYY-MM-DDTHH:mm:ssZ`. Verify: a `test/dates.test.mjs` case turns
      `2026-11-17T21:48:40.123Z` into `2026-11-17T21:48:40Z`.
- [ ] 1.2 Give `createReporter` a `now` option (default `nowUtc`) and have `result` write `at` as
      the last key (design §1). In `test/progress.test.mjs`, give the harness a fixed `now`, update
      the result assertions, and add a case asserting the literal line from the "A downloaded file"
      scenario. Verify: `npm test` passes.
- [ ] 1.3 Update `test/cli.test.mjs` assertions on whole result lines to allow `at`, and add one
      that each `download` result has an `at` matching `isTimestamp`. Update the result example in
      `docs/downloads.md` and the stdout sentence in the `download` help. Verify: `npm test` passes,
      and the docs example matches the scenario.
- [ ] 1.4 `npm run check` passes.

## 2. `--timestamps` on stderr

- [ ] 2.1 Give `createReporter` a `timestamps` option and stamp each stderr line in `line()`, but
      not the live line (design §3). In `test/progress.test.mjs`, add a `createReporter: timestamps`
      suite asserting the literal lines from the "Download start in a log" and "Summary" scenarios,
      a dim stamp with color on, no stamp on the live line, and no stamp with the option off.
      Verify: `npm test` passes.
- [ ] 2.2 Add `--timestamps` to `download` in `bin/patent-fetch.mjs`, under "Output" in the help,
      and pass it to the reporter. Move error printing into a shared helper, and have `main` print
      errors thrown by `run` with a stamp when the command got `--timestamps` (design §4). In
      `test/cli.test.mjs`, check that every stderr line of a `--timestamps` run starts with a
      `YYYY-MM-DDTHH:mm:ssZ ` stamp, including a stop line that exits 2, and that lines without the
      flag start `patent-fetch: `. Verify: `npm test` passes.
- [ ] 2.3 In `docs/downloads.md`, document `--timestamps` with a sample line and a note that it suits
      runs logged to a file. Verify by reading the sample against the test's expected line.
- [ ] 2.4 `npm run check` passes.

## Workflow follow-up

- Add `--timestamps` to `pf_night` in the run guide once this is in the run checkout.
- Archive the change once it's reviewed and committed.

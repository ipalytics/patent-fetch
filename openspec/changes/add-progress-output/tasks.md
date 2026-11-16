# Tasks

## 1. Reporter

- [ ] 1.1 Add `lib/progress.mjs` with the `ProgressEvent` typedef (design §1), `formatBytes`, and
      `formatDuration` (design §4). Unit-test both in `test/progress.test.mjs` with literal values:
      `512 B`, `950 kB`, `1.21 GB`, `4.2s`, `18s`, `1m28s`, `2h03m`, and the unit boundaries.
- [ ] 1.2 Add `createReporter({ out, err, level, clock })` (design §2–3): level filtering, the
      `lock-busy` first-then-verbose rule, 30 s lines on a non-TTY, and the live line on a TTY with
      250 ms throttling, truncation to `columns`, and clear-and-redraw around `warn` and `result`.
      Unit-test with fake streams and a fake clock: each default and verbose line in design §4,
      quiet printing only warnings and the summary, a 70 s and a 10 s download on a non-TTY, a
      warning mid-download on a TTY landing on its own line, two files in flight on one live line,
      and the summary ending ` in 4m12s`.
- [ ] 1.3 `npm run check` passes.

## 2. Events from lib

- [ ] 2.1 Thread an optional `progress` callback through `download()` into `fetchListing`,
      `listingPage`, `odp.download` (from the existing `onChunk` in `save`), and `acquireLock`, and
      emit each event in design §1. Time `listing-done` and `download-done` with the injected
      clock. Extend `test/odp.test.mjs`, `test/download.test.mjs`, and `test/ledger-lock.test.mjs`
      with `fakeOdp` and a fake clock to assert the exact event sequence for: a 3-page listing, a
      listing 503 then retry, one download, an adopted file, a `--check` run, and a busy lock
      with `--on-busy wait`. Existing tests pass unchanged without `progress`.
- [ ] 2.2 `npm run check` passes.

## 3. CLI

- [ ] 3.1 In `bin/patent-fetch.mjs`, add `-q, --quiet` and `-v, --verbose` to `download`, reject
      both together with an error starting `--quiet:`, build the reporter on
      `process.stdout`/`process.stderr`, and route `warn`, results, and the summary through it.
      Update the `download` help text. Add CLI tests in `test/cli.test.mjs` (or the download CLI
      tests) for: progress lines on stderr with stdout unchanged, `--quiet` leaving only the
      summary for an all-held run, `--verbose` page lines, both flags giving exit 1, and the
      summary ending with a time.
- [ ] 3.2 Update `docs/downloads.md`: what a run prints on stderr, the live line versus log
      output, `--quiet` and `--verbose`, and the run time in the summary. Check that the examples
      match a run against `fakeOdp`.
- [ ] 3.3 `npm run check` passes.

## Workflow follow-up

- Run a real `download --year 2025` on a terminal and with `2> log.txt` to see both output modes.
- If `add-source-pacing` lands first, add a reporter test with two downloads in flight from a
  real run, not just the reporter's fake.
- Archive the change after review.

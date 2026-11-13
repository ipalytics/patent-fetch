# Tasks

## 1. Test harness and CLI skeleton

- [ ] 1.1 Add an `npm test` script (`node --test test/`) and add it to `npm run check`. In
      AGENTS.md, add it to the Commands block and replace the "No tests yet" note. Verify with
      `npm test` running a trivial `test/cli.test.mjs`.
- [ ] 1.2 Add `lib/errors.mjs` with `UsageError`. Replace the greeting in `bin/patent-fetch.mjs`
      with a dispatch table of `{name, options, help, run}`, top-level and per-command `--help`,
      `parseArgs` with `strict: true`, and exit codes 0, 1, and 2 (a one-line stderr message, no
      stack trace). Register `list` with a stub. Verify with `test/cli.test.mjs`, which spawns the
      CLI and checks each `cli` spec scenario: an unknown subcommand, no subcommand, `--help`,
      `list --help`, an unknown flag, and that stdout is empty on errors.
- [ ] 1.3 `npm run check` passes.

## 2. Dates and URLs

- [ ] 2.1 Add `lib/dates.mjs`: parse `YYYY`, `YYYY-MM`, and `YYYY-MM-DD` as a `from` bound (first
      day) or a `to` bound (last day, leap years included), plus UTC helpers for adding days, the
      weekday, and the day of the year. Invalid input throws `UsageError` naming the flag. Verify
      with `test/dates.test.mjs`: month and year bounds, 2024-02 ending on the 29th, `2024-13`
      and `2024-02-30` rejected.
- [ ] 2.2 Add `lib/urls.mjs` with the two templates as constants, plus `humanUrl(path)` and
      `apiUrl(path)`. Verify with `test/urls.test.mjs`, using the spec's `ipg240102.zip` example.
- [ ] 2.3 `npm run check` passes.

## 3. Catalog

- [ ] 3.1 Create `test/fixtures/odp-listing-2026-11-08.json` from the 2026-11-08 ODP listing
      captures for `PTGRAPS`, `PTGRXML`, and `APPXML` (ask the user where they are). Keep only
      data files (`fileTypeText: "Data"`), with only the fields `fileName` and the path from
      `fileDownloadURI` after `/files/`, plus the capture date. Verify it has 1,356, 1,315, and
      1,385 entries.
- [ ] 3.2 Add `lib/catalog-data.mjs` exporting `SNAPSHOT_DATE = "2026-11-08"` and the 64 revision
      file names as a JSDoc-typed array. Verify with a test that it equals the fixture's `_r`
      names.
- [ ] 3.3 Add `lib/catalog.mjs`: era tables per type (product, first and last week, name rule),
      week dates in a range, the `PTGRAPS` `_wk` number, the path with the year from the name,
      and revisions merged after their original. Verify with `test/catalog.test.mjs`: for each
      product, the generated originals over its full listed range equal the fixture's originals
      exactly, and every fixture path equals the generated path.
- [ ] 3.4 `npm run check` passes.

## 4. `list` action and output

- [ ] 4.1 Add `lib/actions/list.mjs`: validate type, country, and range (`UsageError` for each
      spec usage case), clamp to `today`, build rows with all spec fields in order, and return
      notices for the snapshot and for an empty range. Verify with `test/list.test.mjs`, with
      `today` pinned to 2026-11-12, covering each `file-listing` scenario that doesn't need the
      CLI.
- [ ] 4.2 Wire `list` into `bin/patent-fetch.mjs`: the flags `--type`, `--country`, `--year`,
      `--from`, `--to`, and `--format json|csv`; a JSON array to stdout; RFC 4180 CSV with a
      header; notices to stderr. Add `list` to `lib/index.mjs` and drop the placeholder. Verify
      with CLI tests: default JSON parses with exactly the spec fields, CSV header, `--format
      xml` exits 1, the empty range (`[]`, stderr notice, exit 0), and that no API key is needed.
- [ ] 4.3 Add a short `list` usage section to README.md. Verify its examples by running them.
- [ ] 4.4 `npm run check` passes.

## 5. Follow-on edits

- [ ] 5.1 Update `add-download-ledger`: its proposal and design say it creates the first CLI entry
      point. Change them to add `ledger` commands to this dispatch table, and to use
      `lib/urls.mjs` for the manual download link. Update its task 1.2 to match. Verify with
      `npm run check:spec`.
- [ ] 5.2 `npm run check` passes.

## Workflow follow-up

- Archive the change after review, so `cli` and `file-listing` move into `openspec/specs/`.

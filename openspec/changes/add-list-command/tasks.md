# Tasks

Each group ends with a style review: the user reviews the diff, and agreed corrections go into
AGENTS.md as short rules before the next group starts.

## 1. Test harness and URLs

- [x] 1.1 Add an `npm test` script (`node --test test/`) and add it to `npm run check`. In
      AGENTS.md, add it to the Commands block and replace the "No tests yet" note.
- [x] 1.2 Add `lib/urls.mjs` with the two templates as constants, plus `webUrl(path)` and
      `apiUrl(path)`. Verify with `test/urls.test.mjs`, using the spec's `ipg240102.zip` example.
- [x] 1.3 Style review. Record agreed rules in AGENTS.md.
- [x] 1.4 `npm run check` passes.

## 2. Errors and dates

- [x] 2.1 Add `lib/errors.mjs` with `UsageError`.
- [x] 2.2 Add `lib/dates.mjs`: parse `YYYY`, `YYYY-MM`, and `YYYY-MM-DD` as a `from` bound (first
      day) or a `to` bound (last day, leap years included), plus UTC helpers for adding days, the
      weekday, and the day of the year. Invalid input throws `UsageError` naming the flag. Verify
      with `test/dates.test.mjs`: month and year bounds, 2024-02 ending on the 29th, `2024-13`
      and `2024-02-30` rejected.
- [x] 2.3 Style review. Record agreed rules in AGENTS.md.
- [x] 2.4 `npm run check` passes.

## 3. CLI shell

- [x] 3.1 Replace the greeting in `bin/patent-fetch.mjs` with a dispatch table of
      `{name, options, help, run}`, top-level and per-command `--help`, `parseArgs` with
      `strict: true`, and exit codes 0, 1, and 2 (a one-line stderr message, no stack trace).
      Register `list` with a stub.
- [x] 3.2 Add `test/cli.test.mjs`, which spawns the CLI and checks each `cli` spec scenario: an
      unknown subcommand, no subcommand, `--help`, `list --help`, an unknown flag, and that stdout
      is empty on errors.
- [x] 3.3 Style review. Record agreed rules in AGENTS.md.
- [x] 3.4 `npm run check` passes.

## 4. Catalog

- [x] 4.1 Create `test/fixtures/odp-listing.json` from the 2026-11-08 listing captures for
      `PTGRAPS`, `PTGRXML`, and `APPXML` (outside the repo; ask the user for the path). Keep
      only data files (`fileTypeText: "Data"`), each as its path from `fileDownloadURI` after
      `/files/` (the file name is its last segment), plus the capture date. Verify it has 1,356,
      1,315, and 1,385 entries.
- [x] 4.2 Add `lib/catalog-data.mjs` exporting `SNAPSHOT_DATE = "2026-11-08"` and the 64 revision
      file names as a JSDoc-typed array. Verify with a test that it equals the fixture's `_r`
      names.
- [x] 4.3 Add `lib/catalog.mjs`: era tables per type (product, first and last week, name rule),
      week dates in a range, the `PTGRAPS` `_wk` number, the path with the year from the name,
      and revisions merged after their original. Verify with `test/catalog.test.mjs`: for each
      product, the generated originals over its full listed range equal the fixture's originals
      exactly, and every fixture path equals the generated path.
- [x] 4.4 Style review. Record agreed rules in AGENTS.md.
- [x] 4.5 `npm run check` passes.
- [x] 4.6 Add `scripts/build-listing-fixture.mjs <captures-dir>`, which rebuilds the fixture and
      `lib/catalog-data.mjs` from raw captures with no network calls. Document the refresh in
      DEVELOPMENT.md. Verify it reproduces the committed fixture byte for byte.

## 5. `list` action and output

- [x] 5.1 Add `lib/actions/list.mjs`: `list({ type, country, year, from, to, today })` validates type,
      country, and range (`UsageError` for each spec usage case), clamps to `today`, builds rows
      with all spec fields in order, and returns notices for the snapshot and for an empty range.
      Verify with `test/list.test.mjs`, with `today` pinned to 2026-11-12, covering each
      `file-listing` scenario that doesn't need the CLI.
- [x] 5.2 Wire `list` into `bin/patent-fetch.mjs`: the flags `--type`, `--country`, `--year`,
      `--from`, and `--to`; a JSON array to stdout; notices to stderr. Add `list` to
      `lib/index.mjs` and drop the placeholder. Verify with CLI tests: the output parses with
      exactly the spec fields, the empty range (`[]`, stderr notice, exit 0), and that no API key
      is needed.
- [x] 5.3 Add a short `list` usage section to README.md. Verify its examples by running them.
- [x] 5.4 Style review. Record agreed rules in AGENTS.md.
- [x] 5.5 `npm run check` passes.

## 6. Follow-on edits

- [x] 6.1 Ask the user whether to add CSV output (`--format json|csv`) in this change or list it
      as future work. Update the proposal, spec, and tasks to match. (Future work; README shows the
      `jq` one-liner.)
- [x] 6.2 Update `add-download-ledger`: its proposal and design say it creates the first CLI entry
      point. Change them to add `ledger` commands to this dispatch table, and to use
      `lib/urls.mjs` for the manual download link. Update its task 1.2 to match. Verify with
      `npm run check:spec`.
- [x] 6.3 `npm run check` passes.

## Workflow follow-up

- Archive the change after review, so `cli` and `file-listing` move into `openspec/specs/`.

# Proposal

## Why

The CLI is still a skeleton. A `list` command that answers "which US bulk files cover these dates,
and where do I get them?" gives users something useful on day one. It also sets up the CLI
structure, the URL templates, and the test setup that later changes build on, all without a key, a
network call, or any quota spent. It's also where the project's JavaScript style gets set, so the
work goes in small steps with a style review after each.

## What Changes

- New `patent-fetch list` command. It prints the weekly US full-text bulk files for a type and a
  date range, each with a website URL and a bare ODP API download URL.
- Inputs: `--type grant|application` (default `grant`), `--country US` (the default and the only
  value accepted), and either `--year YYYY` or `--from` and `--to`, which default to the type's first
  week and today. Dates take `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`.
- Output is one JSON array on stdout.
- The file list comes from a built-in catalog: a naming rule per bulk product plus a static list of
  known revision files (`_r1`, `_r2`). The command makes no network calls and needs no API key.
- Revised weeks list the original and each known revision, flagged in a `revision` field.
- First real CLI entry point: subcommand dispatch, `--help`, and exit codes (0 ok, 1 usage or
  unexpected error, 2 stopped for the user), in `bin/patent-fetch.mjs`.
- First tests, run with `node --test` and added to `npm run check`. A committed fixture of every
  file name ODP listed on 2026-11-08 proves the catalog reproduces them. It's built from listings
  already captured, so it needs no new requests.

## Out of scope

- Any ODP request: listing, metadata, or download. This change spends no quota.
- Countries other than US, and products other than weekly full-text grants and applications (no
  front-page subsets, images, PatentsView, or DTD and documentation files).
- CSV output (`--format csv`). `jq` covers it:
  `jq -r '.[] | [.date, .file, .apiUrl] | @csv'`. Possible future work.
- File sizes in the catalog or the output. Possible future work.
- A `catalog refresh` that picks up revisions posted after the snapshot from the live listing.
  Possible future work, run by a maintainer, not a user.
- Showing only the latest revision of each week. Possible future work, once it's known whether an
  `_r2` replaces an `_r1`.
- Ledger commands, shared flags such as `--data-dir`, and downloads. `add-download-ledger` adds
  those on top of this entry point.

## Capabilities

### New Capabilities

- `cli`: how the `patent-fetch` command is invoked: subcommands, help, usage errors, and exit
  codes.
- `file-listing`: the `list` command: its inputs, how a type and date range map to bulk files,
  revisions, the URLs reported, and the output.

### Modified Capabilities

None.

## Impact

- `bin/patent-fetch.mjs` becomes the CLI: argv parsing with `node:util` `parseArgs`, dispatch,
  output formatting, and exit codes.
- New `lib/` modules: `actions/list.mjs`, `catalog.mjs`, `catalog-data.mjs`, `urls.mjs`,
  `dates.mjs`, and `errors.mjs`. `lib/index.mjs` drops its placeholder.
- AGENTS.md gains the style rules agreed in each review.
- New `test/` directory with a names-only listing fixture, and an `npm test` script in
  `npm run check`.
- No new dependencies.
- `add-download-ledger` no longer creates the first CLI entry point. Its proposal and tasks need a
  small edit to build on this one, and it reuses `lib/urls.mjs` for its manual download link.

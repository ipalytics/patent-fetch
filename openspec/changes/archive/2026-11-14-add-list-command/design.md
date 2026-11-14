# Design

## Context

See proposal.md for why, and the `cli` and `file-listing` specs for behavior. The repo is a
skeleton: `bin/patent-fetch.mjs` prints a greeting and `lib/index.mjs` exports a placeholder.

The catalog rests on ODP's product listings for `PTGRAPS`, `PTGRXML`, and `APPXML`, captured
2026-11-08. They hold 4,056 data files:

- **Originals:** 3,992 files (1,356 `PTGRAPS`, 1,297 `PTGRXML`, 1,339 `APPXML`). Every one sits on
  its product's weekday (Tuesday for grants, Thursday for applications), with no missing weeks and
  no extra dates. Every name follows from its date by the rules in the spec, `_wk53` years
  included.
- **Revisions:** 64 files (18 grant, 46 application), each next to an original. Their size is 0.81
  to 1.38 times the original's, so they read as full replacement files, not deltas (inferred). They
  come from the 2019-2026 weeks, and some were posted years later. `ipa230713_r1.zip` was posted on
  2026-06-30.
- **URL year folder:** in every path it's the year in the file name, revisions included.
- **Listing dates:** for an `APPXML` revision, `fileDataFromDate` is the posting date, not the
  week. So the catalog dates files by name, never by listing fields.
- **Documents:** the listings also hold 18 non-data files (DTDs and the APS Green Book PDF). They're
  documentation, and `list` leaves them out.

## Goals / Non-Goals

**Goals:**

- A CLI layout that later commands (`ledger`, `download`) slot into without rework.
- `lib/` logic that is pure and testable with an injected date, with all I/O in `bin`.
- A test that proves the catalog against what ODP actually listed.

**Non-Goals:**

- A general argument framework. Subcommands are a small dispatch table.
- Reading the catalog from disk or the network at run time.

## Decisions

### Rules plus a revisions list, not a stored listing

The originals are fully predictable, so storing all 3,992 names would only duplicate the rule. The
catalog is a name rule for each product era plus `lib/catalog-data.mjs`, which exports the snapshot
date and the 64 revision file names. Alternatives:

| Option                                | Why not                                                                                   |
| ------------------------------------- | ----------------------------------------------------------------------------------------- |
| Live listing on each run              | Needs a key and metadata calls, and the names are predictable anyway                      |
| Bundled listing dump (names, ~100 KB) | Duplicates the rule, and a dump still goes stale for weeks after the snapshot             |
| **Rule + revisions list** (chosen)    | Exact for originals through any future date; only revisions after the snapshot are missed |

The revisions data is a typed `.mjs` export rather than JSON, so it's checked by `tsc` and needs no
import attributes. A revision's product and week come from its name, so the list stores names only.

### Layout: `bin` does I/O, `lib/actions` returns data

```
bin/patent-fetch.mjs      argv (parseArgs), dispatch, help, formatting, stderr notices, exit codes
lib/actions/list.mjs      list({type, country, from, to, today}) -> {rows, notices}
lib/catalog.mjs           eras per type, week dates in a range, file names, revisions merge
lib/catalog-data.mjs      SNAPSHOT_DATE, REVISIONS
lib/dates.mjs             parse YYYY / YYYY-MM / YYYY-MM-DD as a range bound, UTC helpers
lib/urls.mjs              webUrl(path), apiUrl(path) - the only place the templates live
lib/errors.mjs            UsageError
lib/index.mjs             re-exports for import
```

- **Actions are pure.** `list` takes validated options and `today`, and returns rows plus notices
  (for example "range ends after the snapshot"). `bin` decides where they print. Tests call the
  action directly, with no process spawning.
- **One object argument.** Functions take one destructured object, as AGENTS.md says. A function
  with one obvious argument takes it bare (`apiUrl(path)`). `today` is a field of the `list`
  argument, not a second parameter.
- **Validation:** `lib` throws a `UsageError` from `lib/errors.mjs` for a bad value. `bin` maps it to exit 1 and anything else to exit 1 with a
  one-line message. Exit 2 is defined now and first used by the ledger.
- **Subcommands:** `bin` reads the first positional, looks it up in a table of
  `{name, options, help, run}`, then calls `parseArgs` with that command's options and
  `strict: true`. `add-download-ledger` adds its entries to the same table.
- **`lib/urls.mjs` is shared** with `add-download-ledger`'s manual download link, which uses the
  same website template.

### Dates are UTC calendar dates

Week dates and bounds are `YYYY-MM-DD` strings, computed with `Date.UTC`, so the local time zone
never shifts a week. "Today" is the UTC date. Around midnight in the US, that can be a day ahead
of US local time, which at most lists a file a few hours before it's posted. That's accepted, as the
spec says. The action takes `today` as a parameter, so tests pin it.

### JSON array, no `--format` yet

`list` prints one JSON array with 2-space indent. We chose an array over NDJSON because "JSON"
output should parse as one document, and a full listing is at most about 2,700 rows. CSV is
future work: `jq -r '.[] | [.date, .file, .apiUrl] | @csv'` covers it today. If added, it's about
15 lines of our own code (RFC 4180 quoting) behind `--format json|csv`.

### Week of the year for `PTGRAPS`

`NN = ceil(dayOfYear / 7)`, zero-padded. It matches all 1,356 listed `PTGRAPS` names, including
the four `_wk53` weeks (in 1980, 1985, 1991, and 1996, each with a Tuesday on December 30 or 31).

### The fixture is the proof

`test/fixtures/odp-listing.json` holds each product's data file paths from the captured listings
(about 160 KB, one per line), with the capture date. Tests check that:

- the catalog's names for each product's full range equal the fixture's originals exactly, with
  none missing and none extra;
- `REVISIONS` equals the fixture's `_r` names;
- the spec scenarios hold, with `today` pinned.

Tests import the fixture as JSON, never the network. `scripts/build-listing-fixture.mjs` builds
it, and `lib/catalog-data.mjs`, from raw listing captures (`fetchedAt` 2026-11-08T06:36Z), which
stay outside the repo. Building makes no requests. A refresh is a new capture, run by hand with the
key (metadata quota only, no downloads), then the script.

### Small steps with style reviews

This change sets the project's JavaScript style. Each task group is small and ends with a review:
the user reads the diff, agreed corrections become short rules in AGENTS.md, and later groups
follow them. Groups go from the smallest file outward: `urls`, then `dates`, the CLI shell, the
catalog, and last the `list` action.

### Quota cost

None. `list` makes no upstream requests and reads no key.

## Risks / Trade-offs

- [USPTO skips or moves a week, for example after an outage] → The rule would print a name that
  doesn't exist. It hasn't happened in 25 years of listings. A wrong URL costs no quota, and the
  download change checks the live listing before any request.
- [Revisions posted after 2026-11-08 are missing] → The stderr notice says so for ranges past the
  snapshot. A maintainer-run `catalog refresh` is listed as future work.
- [The website URL route changes] → `list` only prints it. The template is one constant in
  `lib/urls.mjs`.
- [Opening `webUrl` hits a separate limit] → In a browser, the URL itself answers with JSON
  `{"Location": "<signed URL>"}`, a short-lived CloudFront link on `data.uspto.gov/files/...`.
  It needs the `aws-waf-token` cookie the site's challenge sets, so a plain HTTP client gets the
  HTML app instead. After 8 requests for one file it answers 429, "Please wait 604800 seconds"
  (checked 2026-11-14). Who that count is kept against, and whether it touches the API's 20 a
  year, is unknown. `list` never requests it, and patent-fetch downloads only through `apiUrl`.
- [A future naming change, like `pg` to `ipg` in 2005] → Add an era to the table. The fixture test
  catches it once a newer listing is captured.

## Migration Plan

None. This replaces the placeholder CLI. Rollback is reverting the change.

## Open Questions

- Whether an `_r2` replaces its `_r1` or both are needed. It doesn't change `list`, which shows
  both, but it decides the "latest revision only" option later.

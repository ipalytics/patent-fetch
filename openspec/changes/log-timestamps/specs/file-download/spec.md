## MODIFIED Requirements

### Requirement: Per-file results

Each file SHALL produce one JSON line on stdout when it's resolved, with `date`, `product`, `file`,
`path` (relative to the store directory), `state`, `reason` when there is one, and `at`, the UTC
time it resolved as `YYYY-MM-DDTHH:mm:ss.sssZ`. `state` is one of `held`, `adopted`, `downloaded`,
`missing`, `adoptable`, `bad`, `refused`, or `skipped`. A one-line summary of counts by state, ending
with the run's total time, SHALL go to stderr, including when the run stops.

#### Scenario: A downloaded file

- **WHEN** `ipg240102.zip` is downloaded and stored at 2026-11-17 21:48:40.123 UTC
- **THEN** stdout gains
  `{"date":"2024-01-02","product":"PTGRXML","file":"ipg240102.zip","path":"uspto/ptgrxml/2024/ipg240102.zip","state":"downloaded","at":"2026-11-17T21:48:40.123Z"}`

#### Scenario: A refused file

- **WHEN** the ledger refuses a file for `quota-cap`
- **THEN** its line has `state` `refused`, `reason` `quota-cap`, and an `at`

#### Scenario: Summary with time

- **WHEN** a run downloads 2 files and holds 50, taking 4 minutes 12 seconds
- **THEN** the last stderr line is `patent-fetch: 2 downloaded, 50 held in 4m12s`

## ADDED Requirements

### Requirement: Timestamps on stderr

`download` SHALL take `--timestamps`. With it, every line the run prints to stderr SHALL start with
the UTC time to the second, as `YYYY-MM-DDTHH:mm:ssZ`, and a space, before `patent-fetch: `. That
includes progress lines, warnings, the summary, and a final stop or error line. The live line on a
terminal SHALL NOT be stamped. Without the flag, stderr SHALL be unchanged.

#### Scenario: Download start in a log

- **WHEN** a run with `--timestamps` starts downloading `ipg180628.zip` (139 MB) at
  2026-11-17 21:48:27.9 UTC
- **THEN** stderr has `2026-11-17T21:48:27Z patent-fetch: ipg180628.zip: downloading 139 MB`

#### Scenario: Summary

- **WHEN** a run with `--timestamps` holds 50 files, taking 2 seconds, and ends at
  2026-11-17 21:50:00 UTC
- **THEN** the last stderr line is `2026-11-17T21:50:00Z patent-fetch: 50 held in 2s`

#### Scenario: Stop line

- **WHEN** a run with `--timestamps` stops on a stalled download
- **THEN** its last stderr line starts with a timestamp, then `patent-fetch: `, and the exit code is 2

#### Scenario: Live line

- **WHEN** a run with `--timestamps` has stderr on a terminal and a download is in flight
- **THEN** the live line has no timestamp, and the lines printed above it do

#### Scenario: Without the flag

- **WHEN** a run has no `--timestamps`
- **THEN** every stderr line starts with `patent-fetch: `

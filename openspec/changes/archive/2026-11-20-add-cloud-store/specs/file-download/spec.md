# Spec Delta

## MODIFIED Requirements

### Requirement: Per-file results

Each file SHALL produce one JSON line on stdout when it's resolved, with `date`, `product`, `file`,
`path` (relative to the store directory), `state`, `reason` when there is one, and `at`, the UTC
time it resolved as `YYYY-MM-DDTHH:mm:ss.sssZ`. `state` is one of `held`, `adopted`, `downloaded`,
`copied`, `missing`, `adoptable`, `bad`, `refused`, or `skipped`. `copied` means the file was
filled into a store from another store or a checked copy in staging, with no ODP request. A
one-line summary of counts by state, ending with the run's total time, SHALL go to stderr,
including when the run stops.

#### Scenario: A downloaded file

- **WHEN** `ipg240102.zip` is downloaded and stored at 2026-11-17 21:48:40.123 UTC
- **THEN** stdout gains
  `{"date":"2024-01-02","product":"PTGRXML","file":"ipg240102.zip","path":"uspto/ptgrxml/2024/ipg240102.zip","state":"downloaded","at":"2026-11-17T21:48:40.123Z"}`

#### Scenario: A copied file

- **WHEN** `ipg240102.zip` is held on disk and uploaded to the run's S3 store
- **THEN** its line has `state` `copied`

#### Scenario: A refused file

- **WHEN** the ledger refuses a file for `quota-cap`
- **THEN** its line has `state` `refused`, `reason` `quota-cap`, and an `at`

#### Scenario: Summary with time

- **WHEN** a run downloads 2 files and holds 50, taking 4 minutes 12 seconds
- **THEN** the last stderr line is `patent-fetch: 2 downloaded, 50 held in 4m12s`

### Requirement: Run exit code

A run SHALL exit 0 only when every file in range is `held`, `adopted`, `downloaded`, or `copied`.
A file that is `bad`, `refused`, or `skipped` SHALL let the run continue and make it exit 2 at the
end. A stop SHALL exit 2 at once, leaving later files without a line. A ledger refusal that stops
the run still gets its `refused` line; a failed download gets none, and its stop message names the
file. A downloaded file whose copy to a store fails still gets its `downloaded` line before the
stop.

#### Scenario: All done

- **WHEN** every file in range ends `held`, `adopted`, `downloaded`, or `copied`
- **THEN** the exit code is 0

#### Scenario: One bad file

- **WHEN** one file is `bad` and the rest are `held`
- **THEN** every file gets a line and the exit code is 2

#### Scenario: Upload fails after a download

- **WHEN** `ipg240102.zip` is downloaded and stored on disk, and its upload to the S3 store fails
- **THEN** stdout has its `downloaded` line, stderr names the file and the S3 store, and the exit
  code is 2

### Requirement: Check mode

`download --check` SHALL send no download, copy nothing between stores, and write no records or
staging files. It SHALL fetch listings as a download run does, needing `USPTO_API_KEY` only then; a
listing 429 still writes the ledger's `block`. Files are reported `held`, `adoptable`, `missing`,
`bad`, or `skipped`, and `held` means held in every store of the run. It SHALL exit 0 only when
every file is `held`.

#### Scenario: Complete set

- **WHEN** every file in range is held with a record
- **THEN** each is reported `held`, no ODP request is made, no API key is needed, and the exit code
  is 0

#### Scenario: Gaps

- **WHEN** one file is missing and one held file has no record but passes its checks
- **THEN** they're reported `missing` and `adoptable`, nothing is written or downloaded, and the
  exit code is 2

#### Scenario: Key needed for a listing

- **WHEN** a file in range has no record and `USPTO_API_KEY` isn't set
- **THEN** stderr names `USPTO_API_KEY`, nothing is requested, and the exit code is 1

### Requirement: Progress lines

A download run, with or without `--check`, SHALL print progress lines to stderr, each starting
`patent-fetch: `: the number of files in range at the start, each listing fetch starting and
finishing with its file count, page count, and time, each download or copy between stores starting
with its size and finishing with its time and speed, the zip check after a download or pull, and
the check of a saved file before it's adopted. Stdout SHALL be unchanged.

#### Scenario: Listing fetch

- **WHEN** a run needs the `PTGRXML` listing and fetches it in 3 pages holding 260 files
- **THEN** stderr has `patent-fetch: PTGRXML listing: fetching` before the first page request, and
  a line starting `patent-fetch: PTGRXML listing: 260 files in 3 pages, ` after the last

#### Scenario: One download

- **WHEN** a run downloads `ipg240102.zip` with a listed size of 1,210,000,000 bytes
- **THEN** stderr has `patent-fetch: ipg240102.zip: downloading 1.21 GB` before the request, and a
  line starting `patent-fetch: ipg240102.zip: downloaded 1.21 GB in ` once the download passes its
  checks, before it's copied to any store

#### Scenario: One upload

- **WHEN** a run uploads `ipg240102.zip`, 1,210,000,000 bytes, from disk to `s3://patents/raw`
- **THEN** stderr has a line naming the file, `s3://patents/raw`, and `1.21 GB` before the upload,
  and one with its time and speed after it's verified

#### Scenario: Adopting a saved file

- **WHEN** a file is in the store with no record
- **THEN** stderr says it's checking that file before the check starts

#### Scenario: Stdout unchanged

- **WHEN** a run prints progress
- **THEN** stdout holds only the per-file JSON lines

### Requirement: Download progress over time

While a download or a copy between stores is in flight, the run SHALL report its bytes so far,
percent of the file's size, and speed. When stderr isn't a terminal, it SHALL print a line every
30 s per transfer in flight, whether or not data moved since the last, and none for a transfer that
ends sooner. After 5 s with no data, a line SHALL say how long it has had none in place of the
speed. A copy that moves no data for `--stall-timeout` SHALL stop the run, exit 2, leaving every
store's copy and any checked copy in place.

#### Scenario: Long download to a log file

- **WHEN** stderr is a file and a download takes 70 s
- **THEN** stderr gains two progress lines for it, at about 30 s and 60 s, each with bytes, percent,
  and speed

#### Scenario: Short download

- **WHEN** stderr is a file and a download takes 10 s
- **THEN** stderr has its start and finish lines and no progress line between them

#### Scenario: Data stops

- **WHEN** stderr is a file, `--stall-timeout` is `2m`, and a download's data stops 20 s in
- **THEN** stderr gains lines at about 30 s and 60 s saying `no data for 10s` and `no data for 40s`,
  with the same bytes and percent

#### Scenario: Upload stalls

- **WHEN** `--stall-timeout` is `1m` and an upload sends no data for 1 minute
- **THEN** the run stops with exit 2, stderr names the file, and the file stays where it was

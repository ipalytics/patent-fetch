# Spec Delta

## ADDED Requirements

### Requirement: Progress lines

A download run, with or without `--check`, SHALL print progress lines to stderr, each starting
`patent-fetch: `: the number of files in range at the start, each listing fetch starting and
finishing with its file count, page count, and time, each download starting with its size and
finishing with its time and speed, the zip check after a download, and the check of a saved file
before it's adopted. Stdout SHALL be unchanged.

#### Scenario: Listing fetch

- **WHEN** a run needs the `PTGRXML` listing and fetches it in 3 pages holding 260 files
- **THEN** stderr has `patent-fetch: PTGRXML listing: fetching` before the first page request, and
  a line starting `patent-fetch: PTGRXML listing: 260 files in 3 pages, ` after the last

#### Scenario: One download

- **WHEN** a run downloads `ipg240102.zip` with a listed size of 1,210,000,000 bytes
- **THEN** stderr has `patent-fetch: ipg240102.zip: downloading 1.21 GB` before the request, and a
  line starting `patent-fetch: ipg240102.zip: downloaded 1.21 GB in ` after the file is stored

#### Scenario: Adopting a saved file

- **WHEN** a file is in the store with no record
- **THEN** stderr says it's checking that file before the check starts

#### Scenario: Stdout unchanged

- **WHEN** a run prints progress
- **THEN** stdout holds only the per-file JSON lines

### Requirement: Progress during waits

A run SHALL say on stderr when it waits on something other than its own pacing: a listing page
retry, with the failure and the wait, and a busy ledger lock with `--on-busy wait`, once, with who
holds it and the longest wait.

#### Scenario: Listing retry

- **WHEN** a listing page gets HTTP 503
- **THEN** stderr has `patent-fetch: PTGRXML listing: HTTP 503; retrying in 5s` before the retry

#### Scenario: Busy lock

- **WHEN** another run holds the ledger lock and the run has `--on-busy wait --wait-max 30m`
- **THEN** stderr has one line naming the holder and `30m` before the first wait, and no more while
  it keeps waiting

### Requirement: Download progress over time

While a download is in flight, the run SHALL report its bytes so far, percent of the listed size,
and speed. When stderr isn't a terminal, it SHALL print a line every 30 s per download in flight, and
none for a download that ends sooner.

#### Scenario: Long download to a log file

- **WHEN** stderr is a file and a download takes 70 s
- **THEN** stderr gains two progress lines for it, at about 30 s and 60 s, each with bytes, percent,
  and speed

#### Scenario: Short download

- **WHEN** stderr is a file and a download takes 10 s
- **THEN** stderr has its start and finish lines and no progress line between them

### Requirement: Live line on a terminal

When stderr is a terminal, download progress SHALL be one line rewritten in place, updated at most
4 times a second, instead of the 30 s lines. Any other line, on stdout or stderr, SHALL clear it
first and redraw it after, so no output is printed into it. It SHALL be cleared when no download is
in flight and before the summary.

#### Scenario: Warning during a download

- **WHEN** a warning is printed while the live line is showing
- **THEN** the warning is on its own line, and the live line is redrawn below it

#### Scenario: Ctrl-C

- **WHEN** SIGINT arrives while the live line is showing
- **THEN** the "finishing" message is on its own line, not appended to the live line

### Requirement: Quiet and verbose

`download` SHALL take `-q, --quiet` and `-v, --verbose`. `--quiet` SHALL print only warnings, errors,
stop messages, and the summary, with no live line. `--verbose` SHALL add each listing page, each
pacing wait, and each lock poll. Passing both SHALL be a usage error starting `--quiet:`.

#### Scenario: Quiet run

- **WHEN** the user runs `patent-fetch download --year 2024 --quiet` and every file is held
- **THEN** stderr holds only the summary line

#### Scenario: Verbose listing

- **WHEN** a `--verbose` run fetches a listing in 3 pages
- **THEN** stderr has a line for each page, with its offset and file count

#### Scenario: Both flags

- **WHEN** the user runs `patent-fetch download --year 2024 --quiet --verbose`
- **THEN** stderr has an error starting `--quiet:`, nothing is requested, and the exit code is 1

## MODIFIED Requirements

### Requirement: Per-file results

Each file SHALL produce one JSON line on stdout when it's resolved, with `date`, `product`, `file`,
`path` (relative to the store directory), `state`, and `reason` when there is one. `state` is one of
`held`, `adopted`, `downloaded`, `missing`, `adoptable`, `bad`, `refused`, or `skipped`. A one-line
summary of counts by state, ending with the run's total time, SHALL go to stderr, including when
the run stops.

#### Scenario: A downloaded file

- **WHEN** `ipg240102.zip` is downloaded
- **THEN** stdout gains
  `{"date":"2024-01-02","product":"PTGRXML","file":"ipg240102.zip","path":"uspto/ptgrxml/2024/ipg240102.zip","state":"downloaded"}`

#### Scenario: A refused file

- **WHEN** the ledger refuses a file for `quota-cap`
- **THEN** its line has `state` `refused` and `reason` `quota-cap`

#### Scenario: Summary with time

- **WHEN** a run downloads 2 files and holds 50, taking 4 minutes 12 seconds
- **THEN** the last stderr line is `patent-fetch: 2 downloaded, 50 held in 4m12s`

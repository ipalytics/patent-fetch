# file-download Specification

## Purpose

The `download` command: which files a run covers, how it asks ODP for listings and downloads
within the API's limits, how a fetched file is checked, and how each file's result and the run's
exit code are reported.

## Requirements

### Requirement: Files a run covers

`patent-fetch download` SHALL take `list`'s range flags (`--type`, `--country`, `--year`, `--from`,
`--to`) with the same defaults and usage errors, and SHALL process the same files `list` prints for
them, in the same order, one at a time.

#### Scenario: One year of grants

- **WHEN** the user runs `patent-fetch download --year 2024 --store-dir ./s`
- **THEN** the run covers exactly the files `patent-fetch list --year 2024` prints, in that order

#### Scenario: Bad range

- **WHEN** the user runs `patent-fetch download --year 24 --store-dir ./s`
- **THEN** stderr has an error starting `--year:`, nothing is requested, and the exit code is 1

### Requirement: API key

The API key SHALL come only from `USPTO_API_KEY`. A download run without it SHALL exit 1, naming
the variable, before any request. The key SHALL be sent only to the API host, never to a
redirect's signed URL, and SHALL never appear in output.

#### Scenario: No key

- **WHEN** `patent-fetch download --year 2024 --store-dir ./s` runs without `USPTO_API_KEY`
- **THEN** stderr names `USPTO_API_KEY`, nothing is requested, and the exit code is 1

### Requirement: Listing calls only when needed

A run SHALL fetch a product's ODP listing only when a file in range from that product isn't held
with a record, and at most once per product per run, reading every page until a page is empty or
adds no new file names. A listing call SHALL NOT be a download attempt.

#### Scenario: Every file recorded

- **WHEN** every file in range is held with a record
- **THEN** the run makes no ODP request at all

#### Scenario: One unrecorded file

- **WHEN** two products are in range and only one has a file with no record
- **THEN** the run fetches only that product's listing, once

### Requirement: Listing call failures

A listing call that fails with a network error or HTTP 5xx SHALL be retried once, at least 5 s
later. A second failure, or any other non-200 or non-JSON response, SHALL stop the run with exit 2.
An HTTP 429 SHALL stop it with no retry, as the ledger's rules require.

#### Scenario: One 503

- **WHEN** a listing call gets HTTP 503 and its retry, at least 5 s later, gets 200
- **THEN** the run continues

#### Scenario: Listing 429

- **WHEN** a listing call gets HTTP 429
- **THEN** no retry or other request is sent, and the run exits 2

### Requirement: No listing calls while blocked

When the ledger is on and the key is blocked, the run SHALL send no listing call. It SHALL stop
with exit 2 and the ledger's blocked message instead.

#### Scenario: Blocked key, unrecorded file

- **WHEN** the ledger shows the key blocked and a file in range has no record
- **THEN** no request is sent, stderr gives when the block lifts, and the run exits 2

### Requirement: Files missing from the listing

A file in range that isn't in its product's fetched listing SHALL be reported `skipped` with reason
`unlisted`, with no download, and the run SHALL go on and exit 2 at the end.

#### Scenario: Catalog file not listed

- **WHEN** a missing file in range isn't in its product's listing
- **THEN** it's reported `skipped` with reason `unlisted`, nothing is downloaded for it, and the run
  exits 2 at the end

### Requirement: Download requests

A download SHALL request the file's listing URI, which MUST be the API's file URI for the file's
catalog path, with the key and redirects not followed. A redirect to another host SHALL be fetched without the key. A
redirect that stays on the API host SHALL stop the run with exit 2, sending nothing more.

#### Scenario: Signed redirect

- **WHEN** the API answers 302 with a `Location` on another host
- **THEN** that URL is fetched with no `x-api-key` header

#### Scenario: Redirect to the API host

- **WHEN** the API answers 302 with a `Location` on the API's own host
- **THEN** no further request is sent and the run exits 2

#### Scenario: Listing URI elsewhere

- **WHEN** a file's listing URI isn't under the API's file path, or names a path other than the
  file's catalog path
- **THEN** no request is sent for it and the run exits 2

### Requirement: Pacing

Download requests SHALL start at least 5 s apart. Listing page requests SHALL start at least 1 s
apart. Requests SHALL be sent one at a time.

#### Scenario: Two downloads

- **WHEN** a run downloads two files
- **THEN** the second download request starts at least 5 s after the first

### Requirement: Free space before a download

Before reserving a download, the run SHALL check that the staging directory's filesystem, and the
store's if it's a different one, has at least the listing's `fileSize` plus 256 MiB free. If not,
the file SHALL be reported `skipped` with reason `no-space`, with nothing reserved or sent, and the
run SHALL go on and exit 2 at the end.

#### Scenario: Not enough room

- **WHEN** staging has 1 GiB free and the file's listed size is 2 GiB
- **THEN** it's reported `skipped` with reason `no-space`, the ledger gains no record, and nothing
  is sent

### Requirement: Checks on a fetched file

A fetched file SHALL be stored only if it isn't HTML (by `Content-Type` or body), starts with a zip
signature, matches the listing's `fileSize` in bytes (and `Content-Length`, when the response sends
one), and passes the full zip test. Otherwise its `.part` SHALL be deleted and the run SHALL stop with exit 2.

#### Scenario: Passes

- **WHEN** the fetched bytes match both sizes and pass the zip test
- **THEN** the file is moved into the store, its record is written, it's reported `downloaded`, and
  with the ledger on the outcome is `ok`

#### Scenario: HTML page

- **WHEN** the signed URL returns `text/html`
- **THEN** nothing is stored, with the ledger on the outcome is `html`, and the run exits 2

#### Scenario: Short body

- **WHEN** the body has fewer bytes than the listing's `fileSize`
- **THEN** nothing is stored, with the ledger on the outcome is `rejected`, and the run exits 2

### Requirement: HTTP errors on a download

A download answered with any status other than 200 on the final response (or a 3xx redirect
to the signed URL) SHALL stop the run with exit 2. With the ledger on, a 429 is recorded as
`quota-429` and any other status or a failed request as `http-error`.

#### Scenario: 500 on the signed URL

- **WHEN** the signed URL answers HTTP 500
- **THEN** nothing is stored, with the ledger on the outcome is `http-error`, and the run exits 2

### Requirement: Interrupt with the ledger off

With the ledger off, the first SIGINT or SIGTERM during a download SHALL abort it, delete its
`.part`, and exit 2. With the ledger on, the ledger's interrupt rules apply.

#### Scenario: Ctrl-C, ledger off

- **WHEN** SIGINT arrives mid-download with the ledger off
- **THEN** the `.part` is gone and the exit code is 2

### Requirement: Per-file results

Each file SHALL produce one JSON line on stdout when it's resolved, with `date`, `product`, `file`,
`path` (relative to the store directory), `state`, and `reason` when there is one. `state` is one of
`held`, `adopted`, `downloaded`, `missing`, `adoptable`, `bad`, `refused`, or `skipped`. A one-line
summary of counts by state SHALL go to stderr.

#### Scenario: A downloaded file

- **WHEN** `ipg240102.zip` is downloaded
- **THEN** stdout gains
  `{"date":"2024-01-02","product":"PTGRXML","file":"ipg240102.zip","path":"uspto/ptgrxml/2024/ipg240102.zip","state":"downloaded"}`

#### Scenario: A refused file

- **WHEN** the ledger refuses a file for `quota-cap`
- **THEN** its line has `state` `refused` and `reason` `quota-cap`

### Requirement: Run exit code

A run SHALL exit 0 only when every file in range is `held`, `adopted`, or `downloaded`. A file that
is `bad`, `refused`, or `skipped` SHALL let the run continue and make it exit 2 at the end. A stop
SHALL exit 2 at once, leaving later files without a line. A ledger refusal that stops the run
still gets its `refused` line; a failed download gets none, and its stop message names the file.

#### Scenario: All done

- **WHEN** every file in range ends `held`, `adopted`, or `downloaded`
- **THEN** the exit code is 0

#### Scenario: One bad file

- **WHEN** one file is `bad` and the rest are `held`
- **THEN** every file gets a line and the exit code is 2

### Requirement: Check mode

`download --check` SHALL send no download and write no records or staging files. It SHALL fetch
listings as a download run does, needing `USPTO_API_KEY` only then; a listing 429 still writes the
ledger's `block`. Files are reported `held`, `adoptable`, `missing`, `bad`, or `skipped`. It SHALL
exit 0 only when every file is `held`.

#### Scenario: Complete set

- **WHEN** every file in range is held with a record
- **THEN** each is reported `held`, no request is made, no API key is needed, and the exit code is 0

#### Scenario: Gaps

- **WHEN** one file is missing and one held file has no record but passes its checks
- **THEN** they're reported `missing` and `adoptable`, nothing is written or downloaded, and the
  exit code is 2

#### Scenario: Key needed for a listing

- **WHEN** a file in range has no record and `USPTO_API_KEY` isn't set
- **THEN** stderr names `USPTO_API_KEY`, nothing is requested, and the exit code is 1

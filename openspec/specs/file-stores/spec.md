# file-stores Specification

## Purpose

Where downloaded files are kept, how each kept file is recorded and verified, and how a held,
adopted, or bad file is treated, so a file already held never spends ODP quota.

## Requirements

### Requirement: Store directory

The disk store's root SHALL be `--store <location>` or `--store-dir <path>`, else
`PATENT_FETCH_STORE_DIR`. `--store-dir <path>` is shorthand for `--store <path>`. Passing both, or
`--store` more than once, SHALL exit 1 with an error starting `--store:`. An empty `--store` or
`--store-dir` SHALL exit 1 with an error starting with that flag, and an empty
`PATENT_FETCH_STORE_DIR` counts as unset. A `download` run with no store SHALL exit 1 with an error
that starts `--store:`, before any request.

#### Scenario: No store directory

- **WHEN** the user runs `patent-fetch download --year 2024` with no `--store`, no `--store-dir`,
  and no `PATENT_FETCH_STORE_DIR`
- **THEN** stderr has an error starting `--store:`, no request is made, and the exit code is 1

#### Scenario: Flag wins

- **WHEN** `PATENT_FETCH_STORE_DIR` is `./a` and the run passes `--store-dir ./b`
- **THEN** files are kept under `./b`

#### Scenario: Store flag

- **WHEN** the run passes `--store ./b`
- **THEN** files are kept under `./b`, as with `--store-dir ./b`

#### Scenario: Both flags

- **WHEN** the run passes `--store ./a --store-dir ./b`
- **THEN** stderr has an error starting `--store:`, no request is made, and the exit code is 1

#### Scenario: Empty store flag

- **WHEN** `PATENT_FETCH_STORE_DIR` is `./a` and the run passes `--store ""`
- **THEN** stderr has an error starting `--store:`, no request is made, nothing is kept under `./a`,
  and the exit code is 1

### Requirement: Store locations

`--store` SHALL take a path or a `file:` URL, either naming a disk store. A path is any value with
no URI scheme, where a scheme is two or more characters before `:`. A scheme the tool doesn't know
SHALL exit 1 with an error starting `--store:` that names the scheme, before any request.

#### Scenario: File URL

- **WHEN** the run passes `--store file:///Volumes/pat/store`
- **THEN** files are kept under `/Volumes/pat/store`

#### Scenario: Unknown scheme

- **WHEN** the run passes `--store ftp://host/store`
- **THEN** stderr has an error starting `--store:` that names `ftp`, no request is made, and the
  exit code is 1

### Requirement: Disk layout

A file SHALL be kept at `<store-dir>/<source>/<product>/<year>/<file>`, where `<source>` is the
run's `--source` (default `uspto`) and `<year>/<file>` is the file's ODP listing path under its
product. Every path segment below `<store-dir>` SHALL be lowercase. The file's record SHALL be
`<file>.json` beside it.

#### Scenario: Grant file

- **WHEN** `PTGRXML/2024/ipg240102.zip` is stored with `--store-dir ./s`
- **THEN** it's at `./s/uspto/ptgrxml/2024/ipg240102.zip` and its record at
  `./s/uspto/ptgrxml/2024/ipg240102.zip.json`

### Requirement: File records

A record SHALL be a JSON object with lowercase keys: `v` (`1`), `path` (the listing path, original
case), `filesize` (the listing's `fileSize`), `sha256`, `lastmodified` (the listing's
`fileLastModifiedDateTime`), `verifiedat` (UTC time), and `arrived` (`api` or `manual`). It SHALL be
written only after the file passed the listing size check and the full zip test.

#### Scenario: Record after a download

- **WHEN** a downloaded file passes its checks and is moved into the store
- **THEN** its record has `arrived: "api"`, the listing's `filesize` and `lastmodified`, and the
  sha256 of the stored bytes

#### Scenario: Original case kept

- **WHEN** `PTGRXML/2024/ipg240102.zip` is recorded
- **THEN** the record's `path` is `PTGRXML/2024/ipg240102.zip`

### Requirement: Staging

A download SHALL be written to `<file>.part` in the staging directory, `--staging-dir` (default
`<store-dir>/.staging`), and moved into the store only after it passes every check. An empty
`--staging-dir` SHALL exit 1 with an error starting `--staging-dir:`, before any request. A `.part`
left by an earlier run SHALL be deleted before that file's next download, which starts from zero.

#### Scenario: Default staging

- **WHEN** a run downloads a file with `--store-dir ./s` and no `--staging-dir`
- **THEN** the bytes land in `./s/.staging/` until checked, and only then appear at the store path

#### Scenario: Empty staging flag

- **WHEN** the run passes `--store-dir ./s --staging-dir ""`
- **THEN** stderr has an error starting `--staging-dir:`, no request is made, and the exit code is 1

#### Scenario: Leftover part file

- **WHEN** staging holds `ipg240102.zip.part` from a crashed run and the file is downloaded again
- **THEN** the old `.part` is deleted and the download starts from the first byte

### Requirement: No replace on store

The move SHALL NOT replace a file already at the store path: if one appeared during the download,
the run SHALL leave it in place, delete the `.part`, write no record, and stop, exit 2.

#### Scenario: File saved during the download

- **WHEN** the user saves `ipg240102.zip` at its store path while a run is downloading it
- **THEN** the saved file is kept, the download is deleted, and the run stops; the next run checks
  the saved file and adopts or flags it

#### Scenario: Store path isn't a file

- **WHEN** a directory sits at a file's store path, or the path can't be read for a reason other
  than not existing
- **THEN** the run stops, exit 2, naming the path, before any request for that file

### Requirement: Held file with a record

A file at its store path with a record SHALL count as verified when its size equals the record's
`filesize` and its zip structure (central directory) is intact. No listing call SHALL be made for
it unless the run already fetched that product's listing.

#### Scenario: Held and intact

- **WHEN** the store holds a file whose size matches its record and whose central directory is
  intact
- **THEN** it's reported `held`, and no ODP request is made for it

### Requirement: Adopting a held file without a record

A file at its store path with no record SHALL be checked against the listing's `fileSize` and the
full zip test. If it passes, a record with `arrived: "manual"` SHALL be written, with no ODP
download and nothing appended to the ledger.

#### Scenario: File saved from the website

- **WHEN** the user saves a file from its `webUrl` at its store path, and a run reaches it
- **THEN** the run fetches the listing, checks the file, writes its record with
  `arrived: "manual"`, reports it `adopted`, and makes no download for it

### Requirement: Bad copies are flagged, never replaced

A held file that fails its check, or whose record is unreadable or names a different `path` than
the file's listing path, SHALL be left in place with its record. The run SHALL make no download
for it, name the file and the reason on stderr, go on to other files, and exit 2 at the end. An
error reading the file during its check SHALL NOT flag it: the run SHALL stop as an unexpected
error, leaving the file in place and writing no record.

#### Scenario: Truncated held file

- **WHEN** the store holds a file smaller than its record's `filesize`
- **THEN** it's reported `bad` with reason `size`, nothing is downloaded or deleted, and the run
  exits 2 at the end

#### Scenario: Unreadable record

- **WHEN** a held file's `.json` record isn't valid JSON
- **THEN** it's reported `bad` with reason `record`, and nothing is downloaded or rewritten

#### Scenario: Record copied from another file

- **WHEN** `ipg240102.zip`'s `.json` record says `path: "PTGRXML/2024/ipg240109.zip"`
- **THEN** it's reported `bad` with reason `record`, and no listing or download request is made

#### Scenario: Read error while checking a saved file

- **WHEN** a file in the store with no record matches the listing's size, and reading it fails
  with an I/O error during its zip test
- **THEN** it isn't reported `bad`, no record is written, the file stays in place, stderr starts
  `patent-fetch: unexpected error:`, and the run exits 1

### Requirement: Changed upstream

When a run has a product's listing, a held file whose record's `filesize` or `lastmodified`
differs from the listing SHALL be flagged `bad` with reason `changed`, and SHALL NOT be downloaded.

#### Scenario: Listing size changed

- **WHEN** a run fetched the listing and a held file's record says 100 bytes but the listing says 120
- **THEN** it's reported `bad` with reason `changed`, nothing is downloaded, and the run exits 2 at
  the end

### Requirement: Missing file with an orphan record

A record with no file beside it SHALL NOT count as held. The file SHALL be treated as missing, and
its record replaced when the file is next stored.

#### Scenario: File deleted, record left

- **WHEN** a record exists at its path but its file doesn't
- **THEN** the file is reported `missing` by `--check`, and a download run fetches it

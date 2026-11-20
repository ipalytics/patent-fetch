# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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

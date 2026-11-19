# Spec Delta

## MODIFIED Requirements

### Requirement: Store directory

The disk store's root SHALL be `--store <location>` or `--store-dir <path>`, else
`PATENT_FETCH_STORE_DIR`. `--store-dir <path>` is shorthand for `--store <path>`. Passing both, or
`--store` more than once, SHALL exit 1 with an error starting `--store:`. A `download` run with no
store SHALL exit 1 with an error that starts `--store:`, before any request.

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

## ADDED Requirements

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

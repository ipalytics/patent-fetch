# Spec Delta

## ADDED Requirements

### Requirement: Environment file

`download` and every `ledger` subcommand SHALL take `--env <path>`. The command SHALL read
the file's `NAME=value` lines and use each variable the process environment doesn't set. A
variable the process environment sets to a non-empty value SHALL keep its process value; an empty
one counts as unset. The file SHALL NOT set `HOME` or `XDG_STATE_HOME`, which place machine state.
When the flag is given more than once, the last SHALL be used. The tool SHALL read no file when the
flag isn't given.

#### Scenario: File fills in a setting

- **WHEN** `.env` sets `PATENT_FETCH_STORE_DIR` to a store directory, the process environment
  doesn't set it, and the user runs `patent-fetch download --check --env .env --year 2024`
- **THEN** the run uses that store directory

#### Scenario: Process environment wins

- **WHEN** `.env` sets `PATENT_FETCH_STORE_DIR=./a`, the process environment sets it to `./b`, and
  the run passes `--env .env`
- **THEN** files are kept under `./b`

#### Scenario: Empty process variable

- **WHEN** `.env` sets `USPTO_API_KEY`, the process environment sets it to an empty value, and the
  run passes `--env .env`
- **THEN** the run uses the key from `.env`

#### Scenario: Machine state stays put

- **WHEN** `.env` sets `XDG_STATE_HOME` and the user runs `patent-fetch ledger init --env .env`
- **THEN** the host name is saved where it would be without `--env`

#### Scenario: No flag

- **WHEN** a `.env` file is in the current directory and the run doesn't pass `--env`
- **THEN** the file isn't read

### Requirement: Environment file errors

A file that can't be read SHALL exit 1 with an error starting `--env:`, before any other usage
error and before any request. No error SHALL print a variable's value.

#### Scenario: Missing file

- **WHEN** the run passes `--env ./nope.env` and no such file exists
- **THEN** stderr has an error starting `--env:`, no request is made, and the exit code is 1

#### Scenario: Read before other flags

- **WHEN** the run passes `download --quiet --verbose --env ./nope.env` and no such file exists
- **THEN** stderr has the `--env:` error, not the `--quiet` one

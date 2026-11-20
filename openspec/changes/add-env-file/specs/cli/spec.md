# Spec Delta

## ADDED Requirements

### Requirement: Environment file

`download` and every `ledger` subcommand SHALL take `--env <path>`. The command SHALL read
the file's `NAME=value` lines and use each variable the process environment doesn't set. A
variable the process environment sets SHALL keep its process value. The tool SHALL read no file
when the flag isn't given.

#### Scenario: File fills in a setting

- **WHEN** `.env` sets `PATENT_FETCH_STORE_DIR` to a store directory, the process environment
  doesn't set it, and the user runs `patent-fetch download --check --env .env --year 2024`
- **THEN** the run uses that store directory

#### Scenario: Process environment wins

- **WHEN** `.env` sets `PATENT_FETCH_STORE_DIR=./a`, the process environment sets it to `./b`, and
  the run passes `--env .env`
- **THEN** files are kept under `./b`

#### Scenario: No flag

- **WHEN** a `.env` file is in the current directory and the run doesn't pass `--env`
- **THEN** the file isn't read

### Requirement: Environment file errors

Passing `--env` more than once, or a file that can't be read, SHALL exit 1 with an error
starting `--env:`, before any request. No error SHALL print a variable's value.

#### Scenario: Missing file

- **WHEN** the run passes `--env ./nope.env` and no such file exists
- **THEN** stderr has an error starting `--env:`, no request is made, and the exit code is 1

#### Scenario: Flag given twice

- **WHEN** the run passes `--env a.env --env b.env`
- **THEN** stderr has an error starting `--env:`, no request is made, and the exit code is 1

# Spec Delta

## ADDED Requirements

### Requirement: Environment file

`download` and every `ledger` subcommand SHALL take `--env-file <path>`. The command SHALL read
the file's `NAME=value` lines and use each variable the process environment doesn't set. A
variable the process environment sets SHALL keep its process value. The tool SHALL read no file
when the flag isn't given.

#### Scenario: File fills in a setting

- **WHEN** `.env` sets `PATENT_FETCH_STORE_DIR` to a store directory, the process environment
  doesn't set it, and the user runs `patent-fetch download --check --env-file .env --year 2024`
- **THEN** the run uses that store directory

#### Scenario: Process environment wins

- **WHEN** `.env` sets `PATENT_FETCH_STORE_DIR=./a`, the process environment sets it to `./b`, and
  the run passes `--env-file .env`
- **THEN** files are kept under `./b`

#### Scenario: No flag

- **WHEN** a `.env` file is in the current directory and the run doesn't pass `--env-file`
- **THEN** the file isn't read

### Requirement: Environment file errors

Passing `--env-file` more than once, or a file that can't be read, SHALL exit 1 with an error
starting `--env-file:`, before any request. A variable whose value starts `op://`, and which the
process environment doesn't set, SHALL exit 1 the same way, naming the variable and `op run`. No
error SHALL print a variable's value.

#### Scenario: Missing file

- **WHEN** the run passes `--env-file ./nope.env` and no such file exists
- **THEN** stderr has an error starting `--env-file:`, no request is made, and the exit code is 1

#### Scenario: Flag given twice

- **WHEN** the run passes `--env-file a.env --env-file b.env`
- **THEN** stderr has an error starting `--env-file:`, no request is made, and the exit code is 1

#### Scenario: Unresolved 1Password reference

- **WHEN** `.env.op` sets `USPTO_API_KEY="op://vault/odp/key"`, the process environment doesn't
  set `USPTO_API_KEY`, and the run passes `--env-file .env.op`
- **THEN** stderr has an error starting `--env-file:` that names `USPTO_API_KEY` and `op run`, and
  doesn't contain `op://vault/odp/key`; no request is made, and the exit code is 1

#### Scenario: Reference resolved by op run

- **WHEN** `.env.op` sets `USPTO_API_KEY="op://vault/odp/key"`, and the run is started by
  `op run --env-file .env.op -- patent-fetch download --env-file .env.op ...`, so the process
  environment sets `USPTO_API_KEY`
- **THEN** the run uses the process value and doesn't stop for the reference

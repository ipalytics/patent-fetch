# cli Specification

## Purpose

Defines how the `patent-fetch` command is invoked: subcommands, help, usage errors, and the exit
codes that scripts and schedulers rely on.

## Requirements

### Requirement: Subcommands

`patent-fetch` SHALL take a subcommand as its first argument and run it. An unknown subcommand, or
none, SHALL print usage listing the subcommands to stderr and exit 1.

#### Scenario: Known subcommand

- **WHEN** the user runs `patent-fetch list --year 2024`
- **THEN** the `list` command runs

#### Scenario: Unknown subcommand

- **WHEN** the user runs `patent-fetch frobnicate`
- **THEN** usage is printed to stderr and the exit code is 1

#### Scenario: No subcommand

- **WHEN** the user runs `patent-fetch` with no arguments
- **THEN** usage is printed to stderr and the exit code is 1

### Requirement: Help

`patent-fetch --help`, and `--help` on any subcommand, SHALL print that command's usage to stdout
and exit 0.

#### Scenario: Top-level help

- **WHEN** the user runs `patent-fetch --help`
- **THEN** usage listing the subcommands is printed to stdout and the exit code is 0

#### Scenario: Subcommand help

- **WHEN** the user runs `patent-fetch list --help`
- **THEN** the `list` flags and their defaults are printed to stdout and the exit code is 0

### Requirement: Usage errors

An unknown flag, a missing flag value, or an invalid value SHALL print an error naming the flag to
stderr and exit 1, with nothing written to stdout.

#### Scenario: Unknown flag

- **WHEN** the user runs `patent-fetch list --color red`
- **THEN** stderr names `--color`, stdout is empty, and the exit code is 1

### Requirement: Exit codes

Every command SHALL exit 0 on success, 1 on a usage error or an unexpected error, and 2 when it
stops for the user to act. An unexpected error SHALL print a one-line message to stderr, not a
stack trace.

#### Scenario: Success

- **WHEN** a command completes
- **THEN** the exit code is 0

#### Scenario: Unexpected error

- **WHEN** a command fails with an error it didn't anticipate
- **THEN** stderr has a one-line message and the exit code is 1

### Requirement: Output streams

Command results SHALL go to stdout and nothing else. Progress, notices, warnings, and errors SHALL
go to stderr, so stdout can always be piped into another tool.

#### Scenario: Notice with results

- **WHEN** a command prints results and a notice
- **THEN** stdout holds only the results and the notice is on stderr

#### Scenario: Progress with results

- **WHEN** a download run prints progress lines and per-file results
- **THEN** stdout holds only the results and the progress is on stderr

### Requirement: Terminal colors

Output SHALL be colored only on a stream that is a terminal supporting color. `NO_COLOR` and
`NODE_DISABLE_COLORS` SHALL turn colors off, and each stream SHALL be decided on its own.
`FORCE_COLOR` SHALL turn colors on for stderr anywhere, but stdout SHALL be colored only when it is
a terminal, so piped or redirected results are always plain JSON lines. Text and exit codes are the
same with colors on or off.

#### Scenario: Piped output

- **WHEN** stdout and stderr are pipes or files and `FORCE_COLOR` is unset
- **THEN** neither has an escape code

#### Scenario: NO_COLOR

- **WHEN** `NO_COLOR` is set and stderr is a terminal
- **THEN** stderr has no escape code

#### Scenario: Stdout piped, stderr a terminal

- **WHEN** a download run's stdout is redirected to a file and stderr is a terminal
- **THEN** the file holds plain JSON lines, and stderr is colored

#### Scenario: FORCE_COLOR with stdout redirected

- **WHEN** `FORCE_COLOR` is set and a download run's stdout is redirected to a file
- **THEN** the file holds plain JSON lines, and stderr is colored

#### Scenario: Colors used

- **WHEN** a stream is colored
- **THEN** on stderr the `patent-fetch: ` prefix is dim, warnings and waits are yellow, errors are
  red, and a finished download is green, and on stdout a result's `state` value is colored

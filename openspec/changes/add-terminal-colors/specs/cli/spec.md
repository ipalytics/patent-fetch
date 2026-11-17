# Spec Delta

## ADDED Requirements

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

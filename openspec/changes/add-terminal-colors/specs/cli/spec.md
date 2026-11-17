# Spec Delta

## ADDED Requirements

### Requirement: Terminal colors

Output SHALL be colored only on a stream that is a terminal supporting color. `NO_COLOR` and
`NODE_DISABLE_COLORS` SHALL turn colors off, `FORCE_COLOR` SHALL turn them on anywhere, and each
stream SHALL be decided on its own. Colors only add escape codes around text, so the text, the
JSON, and the exit codes are the same with colors on or off.

#### Scenario: Piped output

- **WHEN** stdout and stderr are pipes or files and `FORCE_COLOR` is unset
- **THEN** neither has an escape code

#### Scenario: NO_COLOR

- **WHEN** `NO_COLOR` is set and stderr is a terminal
- **THEN** stderr has no escape code

#### Scenario: Stdout piped, stderr a terminal

- **WHEN** a download run's stdout is redirected to a file and stderr is a terminal
- **THEN** the file holds plain JSON lines, and stderr is colored

#### Scenario: Colors used

- **WHEN** a stream is colored
- **THEN** on stderr the `patent-fetch: ` prefix is dim, warnings and waits are yellow, errors are
  red, and a finished download is green, and on stdout a result's `state` value is colored

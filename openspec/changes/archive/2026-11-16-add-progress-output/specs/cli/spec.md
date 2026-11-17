# Spec Delta

## MODIFIED Requirements

### Requirement: Output streams

Command results SHALL go to stdout and nothing else. Progress, notices, warnings, and errors SHALL
go to stderr, so stdout can always be piped into another tool.

#### Scenario: Notice with results

- **WHEN** a command prints results and a notice
- **THEN** stdout holds only the results and the notice is on stderr

#### Scenario: Progress with results

- **WHEN** a download run prints progress lines and per-file results
- **THEN** stdout holds only the results and the progress is on stderr

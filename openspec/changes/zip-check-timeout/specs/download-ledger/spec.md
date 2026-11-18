## MODIFIED Requirements

### Requirement: Stalled downloads

When the ledger is on and a download stalls past `--stall-timeout`, the runner SHALL append an
outcome with `sent: true` and result `stalled`. It counts, and the file's next attempt needs
`--allow-repeat`. A download whose zip test stalls past `--stall-timeout` SHALL be recorded the same
way, with a detail that says the stall was in the zip check.

#### Scenario: Stall recorded

- **WHEN** a download stalls with the ledger on
- **THEN** the ledger gains a `stalled` outcome for that reservation and the process exits 2

#### Scenario: Next run after a stall

- **WHEN** a file's only earlier attempt is `stalled` and a run without `--allow-repeat` reaches it
- **THEN** it's refused with `needs-allow-repeat`, no request is sent, and the run exits 2

#### Scenario: Zip check stall recorded

- **WHEN** a download completes with the ledger on and its zip test then stalls
- **THEN** the ledger gains a `stalled` outcome for that reservation whose detail names the zip
  check, and the process exits 2

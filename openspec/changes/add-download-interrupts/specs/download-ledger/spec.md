# Spec Delta

## MODIFIED Requirements

### Requirement: Interrupted downloads

When the ledger is on and downloads are aborted by a second SIGINT or by SIGTERM, the runner SHALL,
for each download in flight, abort the request, delete the partial file, and append an outcome with
`sent: true` and result `aborted`. It SHALL then release the lock and exit with code 2. A first
SIGINT is a graceful stop: downloads in flight finish and their outcomes are recorded as usual. A signal after the abort stage SHALL exit at once. An
attempt left with no outcome counts and needs `--allow-repeat`, like any other unresolved attempt.

#### Scenario: Interrupt mid-download

- **WHEN** SIGTERM arrives while a download is in flight
- **THEN** the ledger gains an `aborted` outcome for that reservation, the lock is gone, and the
  process exits 2

#### Scenario: Two Ctrl-Cs mid-download

- **WHEN** SIGINT arrives while a download is in flight, then again over 1 s later
- **THEN** the ledger gains an `aborted` outcome for that reservation, the lock is gone, and the
  process exits 2

#### Scenario: Second signal

- **WHEN** a signal arrives after the abort stage, before the outcome is written
- **THEN** the process exits at once, the reservation has no outcome, and it counts as unresolved

## ADDED Requirements

### Requirement: Stalled downloads

When the ledger is on and a download stalls past `--stall-timeout`, the runner SHALL append an
outcome with `sent: true` and result `stalled`. It counts, and the file's next attempt needs
`--allow-repeat`.

#### Scenario: Stall recorded

- **WHEN** a download stalls with the ledger on
- **THEN** the ledger gains a `stalled` outcome for that reservation and the process exits 2

#### Scenario: Next run after a stall

- **WHEN** a file's only earlier attempt is `stalled` and a run without `--allow-repeat` reaches it
- **THEN** it's refused with `needs-allow-repeat`, no request is sent, and the run exits 2

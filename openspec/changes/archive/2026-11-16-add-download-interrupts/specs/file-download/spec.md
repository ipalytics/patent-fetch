# Spec Delta

## ADDED Requirements

### Requirement: Graceful stop on the first SIGINT

The first SIGINT during a download run SHALL let every download in flight finish, with its checks,
store move, and record, and SHALL start no new file. A listing call or pacing wait in progress
SHALL end at once. The run then exits 2, with or without the ledger, even when no file is left, so a
loop over ranges stops too. stderr SHALL say at once which files are finishing and that another
Ctrl-C aborts them.

#### Scenario: Ctrl-C mid-download

- **WHEN** SIGINT arrives once while `ipg240102.zip` is downloading, with `ipg240109.zip` next
- **THEN** `ipg240102.zip` gets its `downloaded` line, no request is sent for `ipg240109.zip`, and
  the exit code is 2

#### Scenario: Ctrl-C between downloads

- **WHEN** SIGINT arrives once during the pacing wait before a download
- **THEN** that download's request is never sent and the run exits 2 without waiting out the gap

#### Scenario: Ledger on

- **WHEN** SIGINT arrives once mid-download with the ledger on and the download then succeeds
- **THEN** the ledger records `ok` for it, the lock is released, and the exit code is 2

#### Scenario: Ctrl-C on the last file

- **WHEN** SIGINT arrives once while the last file in range is downloading
- **THEN** it gets its `downloaded` line, stderr says nothing is left in range, and the exit code
  is 2

### Requirement: Abort on a second SIGINT or on SIGTERM

A second SIGINT, or any SIGTERM, during a download run SHALL abort every download in flight, delete
their `.part` files, and exit 2, with or without the ledger. A SIGINT within 1 s of the previous one SHALL
count as the same one, since a wrapper process can deliver one keypress twice.

#### Scenario: Two Ctrl-Cs, ledger off

- **WHEN** SIGINT arrives mid-download with the ledger off, then again 2 s later
- **THEN** the `.part` is gone, no line is printed for that file, and the exit code is 2

#### Scenario: SIGTERM

- **WHEN** SIGTERM arrives mid-download
- **THEN** the download is aborted at once, its `.part` is gone, and the exit code is 2

#### Scenario: One keypress delivered twice

- **WHEN** two SIGINTs arrive 100 ms apart mid-download
- **THEN** the download finishes as for one SIGINT

### Requirement: Exit at once on the last signal

A signal after the abort stage SHALL end the process at once by that signal, without waiting for
any cleanup.

#### Scenario: Three Ctrl-Cs

- **WHEN** SIGINT arrives three times, each over 1 s apart, mid-download
- **THEN** the process ends by SIGINT before the abort finishes its cleanup

### Requirement: Stall timeout

A download SHALL be abandoned when no response or body data arrives for `--stall-timeout` (default
`60s`; takes `s`, `m`, or `h`, and must be more than 0 and at most `24h`) on either request. Its `.part` SHALL be
deleted and the run SHALL stop with exit 2, naming the file and the stall. With the ledger on, the
outcome is `stalled`.

#### Scenario: Body stops mid-transfer

- **WHEN** the signed URL sends headers and part of the body, then nothing for longer than
  `--stall-timeout 1s`
- **THEN** nothing is stored, the `.part` is gone, stderr names the file and the stall, and the
  exit code is 2

#### Scenario: Slow but moving

- **WHEN** a body arrives with gaps between chunks always shorter than `--stall-timeout`
- **THEN** the download completes, however long it takes in all

#### Scenario: Bad value

- **WHEN** `--stall-timeout 0s`, `--stall-timeout 10`, or `--stall-timeout 25h` is passed
- **THEN** stderr starts `patent-fetch: --stall-timeout:`, nothing is requested, and the exit code
  is 1

## REMOVED Requirements

### Requirement: Interrupt with the ledger off

**Reason**: Replaced by "Graceful stop on the first SIGINT", "Abort on a second SIGINT or on
SIGTERM", and "Exit at once on the last signal", which apply with the ledger on or off.

**Migration**: Press Ctrl-C twice (over 1 s apart), or send SIGTERM, to abort a download in flight
as one Ctrl-C did before.

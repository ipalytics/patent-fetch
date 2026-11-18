## MODIFIED Requirements

### Requirement: Stall timeout

A download SHALL be abandoned when no response or body data arrives for `--stall-timeout` (default
`60s`; takes `s`, `m`, or `h`, and must be more than 0 and at most `24h`) on either request. Its `.part` SHALL be
deleted and the run SHALL stop with exit 2, naming the file and the stall. With the ledger on, the
outcome is `stalled`. The full zip test, and the hash of a saved file being adopted, SHALL be held
to the same limit on data read: one that reads nothing for `--stall-timeout` SHALL stop the run with
exit 2, naming the file and what stalled.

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

#### Scenario: Zip check stalls after a download

- **WHEN** a download completes and its zip test then reads nothing for longer than
  `--stall-timeout 1s`
- **THEN** nothing is stored, the `.part` is gone, no line is printed for that file, stderr names
  the file and says its zip check stalled, and the exit code is 2

#### Scenario: Zip check of a saved file stalls

- **WHEN** a file in the store with no record matches the listing's size, and its zip test reads
  nothing for longer than `--stall-timeout 1s`
- **THEN** the file is left in place with no record, no line is printed for it, stderr names the
  file and says its zip check stalled, nothing is downloaded, and the exit code is 2

#### Scenario: Hash of a saved file stalls

- **WHEN** a file in the store with no record passes its zip test, and the hash for its record
  reads nothing for longer than `--stall-timeout 1s`
- **THEN** the file is left in place with no record, no line is printed for it, stderr names the
  file and says hashing stalled, and the exit code is 2

#### Scenario: Slow but moving check

- **WHEN** a zip test reads data with gaps always shorter than `--stall-timeout`
- **THEN** the check completes, however long it takes in all

### Requirement: Abort on a second SIGINT or on SIGTERM

A second SIGINT, or any SIGTERM, during a download run SHALL abort every download in flight, delete
their `.part` files, and exit 2, with or without the ledger. A SIGINT within 1 s of the previous one SHALL
count as the same one, since a wrapper process can deliver one keypress twice. A download whose zip test is
running SHALL end promptly on the abort, even when the test has stopped reading.

#### Scenario: Two Ctrl-Cs, ledger off

- **WHEN** SIGINT arrives mid-download with the ledger off, then again 2 s later
- **THEN** the `.part` is gone, no line is printed for that file, and the exit code is 2

#### Scenario: SIGTERM

- **WHEN** SIGTERM arrives mid-download
- **THEN** the download is aborted at once, its `.part` is gone, and the exit code is 2

#### Scenario: One keypress delivered twice

- **WHEN** two SIGINTs arrive 100 ms apart mid-download
- **THEN** the download finishes as for one SIGINT

#### Scenario: Abort during a stuck zip check

- **WHEN** a download's zip test has stopped reading, and SIGTERM arrives
- **THEN** the run ends within a second, the `.part` is gone, and the exit code is 2

### Requirement: Checks on a fetched file

A fetched file SHALL be stored only if it isn't HTML (by `Content-Type` or body), starts with a zip
signature, matches the listing's `fileSize` in bytes (and `Content-Length`, when the response sends
one), and passes the full zip test. Otherwise its `.part` SHALL be deleted and the run SHALL stop with exit 2.
Only bad zip data SHALL fail the zip test: an error reading the `.part` SHALL stop the run as an
unexpected error, not reject the file.

#### Scenario: Passes

- **WHEN** the fetched bytes match both sizes and pass the zip test
- **THEN** the file is moved into the store, its record is written, it's reported `downloaded`, and
  with the ledger on the outcome is `ok`

#### Scenario: HTML page

- **WHEN** the signed URL returns `text/html`
- **THEN** nothing is stored, with the ledger on the outcome is `html`, and the run exits 2

#### Scenario: Short body

- **WHEN** the body has fewer bytes than the listing's `fileSize`
- **THEN** nothing is stored, with the ledger on the outcome is `rejected`, and the run exits 2

#### Scenario: Read error during the zip test

- **WHEN** reading the `.part` fails with an I/O error during its zip test
- **THEN** nothing is stored, the `.part` is gone, stderr starts `patent-fetch: unexpected error:`,
  with the ledger on the reservation has no outcome, and the run exits 1

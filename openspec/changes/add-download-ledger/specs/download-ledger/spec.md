# Spec Delta

## Purpose

Keeps our own count of ODP download attempts per file and per API key label. ODP doesn't report
usage, so this count is the only guard on the 20-downloads-a-year quota.

## ADDED Requirements

### Requirement: Ledger location

The ledger SHALL live at `<data-dir>/ledger/<key-label>/`, holding `attempts.jsonl` and, while a
runner holds it, `ledger.lock`. `--data-dir` defaults to `./data` and `--key-label` to `default`.
The label names the API key without being derived from it.

#### Scenario: Default location

- **WHEN** `patent-fetch ledger init` runs with no flags
- **THEN** it creates `./data/ledger/default/attempts.jsonl`

#### Scenario: Separate labels are separate ledgers

- **WHEN** attempts are recorded under `--key-label a`
- **THEN** `ledger status --key-label b` doesn't count them

### Requirement: A missing ledger is never zero

A command that would send a download request SHALL stop with exit code 2 when the ledger file is
missing. It SHALL NOT create the ledger itself or treat a missing ledger as zero attempts. Only
`ledger init` and `ledger import` create a ledger.

#### Scenario: Download with no ledger

- **WHEN** a command that would send a download request runs and `attempts.jsonl` is missing
- **THEN** it sends nothing, names the missing path, and exits 2

#### Scenario: Init refuses to overwrite

- **WHEN** `ledger init` runs and `attempts.jsonl` already exists
- **THEN** it leaves the file unchanged and exits 2

### Requirement: Append-only attempt records

`attempts.jsonl` SHALL hold one JSON record per line, each with a unique `id`. A `reserve` record
starts an attempt for a file. An `outcome` record with the same `id` says whether a request was
sent and how it ended. `block` and `unblock` records apply to the whole key, not a file. Existing
lines SHALL NOT be rewritten or removed.

#### Scenario: An attempt that is sent

- **WHEN** an attempt is reserved and its request is sent and completes
- **THEN** the ledger gains one `reserve` line and one `outcome` line with `sent: true`, and no
  earlier line changes

### Requirement: Reservations name the file and its listing path

Each `reserve` record SHALL hold `file`, as `<product>/<fileName>`, which is what counts are kept
by. It SHALL also hold `path`, the listing's file path under the product, including any year
folder, with no host or query string.

#### Scenario: Year folder kept

- **WHEN** a file listed at `.../products/files/PTGRAPS/1986/pftaps19860624_wk25.zip` is reserved
- **THEN** the record has `file` `PTGRAPS/pftaps19860624_wk25.zip` and `path`
  `PTGRAPS/1986/pftaps19860624_wk25.zip`

### Requirement: Record before send

A download request SHALL NOT be sent until its `reserve` record has been appended and flushed to
disk, and the count that includes it allows the request.

#### Scenario: Crash after reserving

- **WHEN** a runner reserves an attempt and exits before writing an outcome
- **THEN** the `reserve` line is on disk with no matching `outcome`

### Requirement: Counted attempts

A file's count SHALL be its `reserve` records dated within the last 365 days, minus those whose
outcome has `sent: false`. A reservation with no outcome SHALL count.

#### Scenario: A refused reservation doesn't count

- **WHEN** a reservation's outcome has `sent: false`
- **THEN** it isn't included in that file's count

#### Scenario: Old attempts age out

- **WHEN** a file's only reservation is dated 366 days ago
- **THEN** its count is 0

#### Scenario: Unresolved attempts count

- **WHEN** a file has a reservation with no outcome
- **THEN** that reservation is included in its count

### Requirement: Cap of 15 per file

A request SHALL be sent only when the file's count, including the new reservation, is at most 15.
Otherwise the runner SHALL record an outcome with `sent: false` and reason `quota-cap`, and send
nothing for that file.

#### Scenario: Fifteenth attempt allowed

- **WHEN** a file has 14 counted attempts and a new one is reserved
- **THEN** the request may be sent

#### Scenario: Sixteenth attempt refused

- **WHEN** a file has 15 counted attempts and a new one is reserved
- **THEN** the reservation gets an outcome with `sent: false` and reason `quota-cap`, no request is
  sent, and the manual download link for that file is printed

### Requirement: Manual download link

The manual download link SHALL be `https://data.uspto.gov/ui/datasets/products/files/<path>` when
the ledger holds the file's `path`. Otherwise it SHALL be the product page,
`https://data.uspto.gov/bulkdata/datasets/<product in lower case>`. The link SHALL contain no key
and no query string. It's for a person in a browser, and it's the same URL `list` prints as
`webUrl`.

#### Scenario: Link from a recorded path

- **WHEN** the ledger holds `path` `PTGRAPS/1986/pftaps19860624_wk25.zip` for that file
- **THEN** the link is
  `https://data.uspto.gov/ui/datasets/products/files/PTGRAPS/1986/pftaps19860624_wk25.zip`

#### Scenario: Path unknown

- **WHEN** the ledger has no `path` for `PTGRXML/x.zip`
- **THEN** the link is `https://data.uspto.gov/bulkdata/datasets/ptgrxml`, with a note that the file
  must be found on that page

### Requirement: Link command

`patent-fetch ledger link <product>/<file>` SHALL print the file's manual download link and exit 0,
whether or not the file is capped. It SHALL read without the lock.

#### Scenario: Link for a file below the cap

- **WHEN** `ledger link PTGRAPS/pftaps19860624_wk25.zip` runs for a file with 1 counted attempt
- **THEN** it prints the link and exits 0

### Requirement: Earlier unsuccessful attempts need --allow-repeat

When a file has a counted attempt whose outcome isn't a verified success or `quota-429`, or that
has no outcome, a new attempt SHALL be refused unless `--allow-repeat` is passed. A refusal records `sent: false` with
reason `needs-allow-repeat` and stops the run with exit code 2. `--allow-repeat` never lifts the cap.

#### Scenario: Retry after a crash

- **WHEN** a file has an unresolved reservation and a run without `--allow-repeat` reaches it
- **THEN** no request is sent and the run exits 2, naming the file

#### Scenario: A 429 doesn't need --allow-repeat

- **WHEN** a file's only earlier attempt has result `quota-429` and the key isn't blocked
- **THEN** a new attempt for it may be sent without `--allow-repeat`

#### Scenario: Allowed repeat still capped

- **WHEN** `--allow-repeat` is passed for a file with 15 counted attempts
- **THEN** the attempt is refused with reason `quota-cap`

### Requirement: An HTTP 429 stops the run and blocks the key

A download that gets HTTP 429 SHALL be recorded as an outcome with `sent: true` and result
`quota-429`. A 429 on any other ODP call SHALL be recorded as a `block` record. Either SHALL stop
the run with exit code 2, with no retry. The 429 SHALL count toward the file's cap like any sent
attempt.

#### Scenario: 429 on a download

- **WHEN** a download request gets HTTP 429
- **THEN** its outcome is `sent: true` with result `quota-429`, no other request is sent, and the
  run exits 2

#### Scenario: 429 on a listing call

- **WHEN** a listing call gets HTTP 429 during a run
- **THEN** a `block` record is appended, no other request is sent, and the run exits 2

### Requirement: Blocked until the weekly reset

The key SHALL be blocked while its latest `quota-429` outcome or `block` record is later than its
latest `unblock` record and the current time is before the first Sunday 00:00 UTC after that 429.
While blocked, every new reservation SHALL get an outcome with `sent: false` and reason
`key-blocked`, send nothing, and exit 2. The message SHALL give the time the block lifts, say that a
download 429 may also mean the file's yearly cap, and print the file's manual download link.

#### Scenario: Blocked mid-week

- **WHEN** the latest 429 was at Wednesday 10:00 UTC and a reservation is made Thursday
- **THEN** it is refused with `key-blocked`, the message gives Sunday 00:00 UTC as when the block
  lifts, and the run exits 2

#### Scenario: Block lifts at the reset

- **WHEN** the latest 429 was at Saturday 23:00 UTC and a reservation is made Sunday 00:01 UTC
- **THEN** it isn't refused for `key-blocked`

#### Scenario: Block lifted by hand

- **WHEN** an `unblock` record is later than the latest 429
- **THEN** reservations aren't refused for `key-blocked`

### Requirement: Probably capped after repeated 429s

A file with `quota-429` outcomes in two different reset weeks SHALL be refused with an outcome of
`sent: false` and reason `likely-capped`, unless `--allow-repeat` is passed. The message SHALL
include its manual download link.

#### Scenario: Second week's 429

- **WHEN** a file got a `quota-429` in each of two different reset weeks and a run without
  `--allow-repeat` reaches it
- **THEN** no request is sent, the outcome reason is `likely-capped`, and its manual link is
  printed

### Requirement: Unblock command

`patent-fetch ledger unblock` SHALL take the lock, append an `unblock` record, and exit 0. It SHALL
exit 0 with a note, appending nothing, when the key isn't blocked.

#### Scenario: Unblock a blocked key

- **WHEN** `ledger unblock` runs while the key is blocked
- **THEN** an `unblock` record is appended and the next reservation isn't refused for `key-blocked`

### Requirement: Torn and malformed lines

A final line without a trailing newline SHALL be ignored, with a warning: it's a write that didn't
finish, so nothing was sent for it. Any other line that isn't a valid record SHALL stop the command
with exit code 2, without changing the ledger.

#### Scenario: Torn final line

- **WHEN** the last line of `attempts.jsonl` has no trailing newline
- **THEN** the command warns, ignores that line, and continues

#### Scenario: Corrupt line in the middle

- **WHEN** a line other than the last isn't valid JSON or isn't a valid record
- **THEN** the command exits 2 and names the line number

### Requirement: No secrets in records

Ledger records SHALL NOT contain the API key, or the query string of any signed URL.

#### Scenario: Key never written

- **WHEN** any record is appended while the key is set in the environment
- **THEN** the key's value doesn't appear in `attempts.jsonl`

### Requirement: One runner per ledger

A command that appends to the ledger SHALL first create `ledger.lock` exclusively, holding the
runner's pid, host, run id, and start time. It SHALL remove the lock on exit, including after an
error or an interrupt. `ledger status` SHALL read without the lock.

#### Scenario: Lock released after an error

- **WHEN** a command holding the lock fails
- **THEN** `ledger.lock` no longer exists after it exits

#### Scenario: Status while locked

- **WHEN** another runner holds the lock
- **THEN** `ledger status` still reports counts and exits 0

### Requirement: Busy lock stops by default

When the lock is held, `--on-busy stop`, the default, SHALL exit with code 2 and name the holder.
`--on-busy wait` SHALL retry until `--wait-max` (default `30m`) has passed, then exit 2.

#### Scenario: Busy, default

- **WHEN** a ledger-writing command starts while another live runner holds the lock
- **THEN** it exits 2, naming the holder's host, pid, and start time

#### Scenario: Busy, waiting

- **WHEN** `--on-busy wait --wait-max 1m` is passed and the holder releases the lock within a minute
- **THEN** the command takes the lock and continues

### Requirement: Stale locks

A lock whose host is this machine and whose pid is no longer running SHALL be taken over, with a
warning naming the old holder. A lock from another host SHALL be treated as busy.
`patent-fetch ledger unlock` SHALL remove a lock by hand.

#### Scenario: Holder died

- **WHEN** the lock names this host and a pid that isn't running
- **THEN** the new runner replaces the lock, warns, and continues

#### Scenario: Lock from another host

- **WHEN** the lock names another host
- **THEN** it's treated as busy, whatever its pid

### Requirement: Ledger status

`patent-fetch ledger status` SHALL print, for each file with records, its count, the date of its
last attempt, whether it has an unresolved reservation, and, for a file at the cap or probably
capped, its manual download link. When the key is blocked, it SHALL first print the time of the
429 and when the block lifts. `ledger status <product>/<file>` SHALL print that file's records. `--json` SHALL
print the same data as JSON.

#### Scenario: Status of one file

- **WHEN** `ledger status PTGRXML/x.zip` runs for a file with two counted attempts
- **THEN** it prints both records and a count of 2

#### Scenario: Status while blocked

- **WHEN** `ledger status` runs while the key is blocked
- **THEN** it prints the 429's time and the Sunday 00:00 UTC when the block lifts, and exits 0

#### Scenario: Capped file shows its link

- **WHEN** `ledger status` runs and a file has 15 counted attempts
- **THEN** that file's row includes its manual download link

### Requirement: Import by union

`patent-fetch ledger import <path>` SHALL add every record from another `attempts.jsonl` whose `id`
isn't already in the ledger, and SHALL NOT change or drop existing records. Importing the same
source twice SHALL add nothing the second time. A file's count SHALL never go down because of an
import.

#### Scenario: Re-import is a no-op

- **WHEN** the same `attempts.jsonl` is imported twice
- **THEN** the second import adds 0 records

#### Scenario: Import into a missing ledger

- **WHEN** `ledger import` runs and no ledger exists yet
- **THEN** it creates the ledger with the imported records

### Requirement: Import from the spike ledger

`ledger import` SHALL accept the spike's `ledger.json` (`{ files: { "<product>/<file>": { attempts:
[...] } } }`). Each attempt SHALL become a `reserve` record and an `outcome` record with
`sent: true`, with ids derived only from the file and the attempt's time, so re-importing it adds
nothing. `path` SHALL come from the file's recorded source URL when the spike has one.

#### Scenario: Spike ledger counts

- **WHEN** a spike `ledger.json` with one attempt for each of 31 files is imported
- **THEN** each of those 31 files has a count of 1

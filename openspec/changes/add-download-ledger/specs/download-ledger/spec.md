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

A file's count SHALL be its `reserve` records dated within the count window, minus those whose
outcome has `sent: false`. A reservation with no outcome SHALL count. The window starts at the
earlier of 365 days before now and Jan 1 00:00 UTC of the current year, and a reservation dated
exactly at the start counts. That makes the count at least as high as both a calendar-year and a
rolling-year reading of ODP's limit.

#### Scenario: A refused reservation doesn't count

- **WHEN** a reservation's outcome has `sent: false`
- **THEN** it isn't included in that file's count

#### Scenario: Old attempts age out

- **WHEN** a file's only reservation is dated 366 days ago, on a day mid-year
- **THEN** its count is 0

#### Scenario: Calendar year kept on Dec 31 of a leap year

- **WHEN** it is 2028-12-31 12:00 UTC and a file's only reservation is dated 2028-01-01 00:00 UTC,
  which is 365 days and 12 hours earlier
- **THEN** its count is 1

#### Scenario: Window start is inclusive

- **WHEN** a file's only reservation is dated exactly 365 days before now, mid-year
- **THEN** its count is 1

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
the ledger holds the file's `path`, or when the file name is a `PTGRAPS`, `PTGRXML`, or `APPXML`
weekly file whose path the `list` catalog builds. Otherwise it SHALL be the product page,
`https://data.uspto.gov/bulkdata/datasets/<product in lower case>`. The link SHALL contain no key
and no query string. It's for a person in a browser, and it's the same URL `list` prints as
`webUrl`.

#### Scenario: Link from a recorded path

- **WHEN** the ledger holds `path` `PTGRAPS/1986/pftaps19860624_wk25.zip` for that file
- **THEN** the link is
  `https://data.uspto.gov/ui/datasets/products/files/PTGRAPS/1986/pftaps19860624_wk25.zip`

#### Scenario: Path from the catalog

- **WHEN** the ledger has no `path` for `PTGRXML/ipg240102.zip`
- **THEN** the link is `https://data.uspto.gov/ui/datasets/products/files/PTGRXML/2024/ipg240102.zip`

#### Scenario: Path unknown

- **WHEN** the ledger has no `path` for `PTAPPCLM/x.zip`
- **THEN** the link is `https://data.uspto.gov/bulkdata/datasets/ptappclm`, with a note that the file
  must be found on that page

### Requirement: Order of refusals

A new reservation SHALL be checked in this order, and the first check that fails decides the
outcome: `key-blocked`, then `quota-cap`, then `likely-capped`, then `needs-allow-repeat`. So a file
at the cap always gets `quota-cap` and its manual download link.

#### Scenario: Capped file that also has an unresolved attempt

- **WHEN** a file has 15 counted attempts, one of them unresolved, and runs without `--allow-repeat`
- **THEN** the reservation's outcome is `quota-cap`, not `needs-allow-repeat`, and the manual link
  is printed

### Requirement: Refusals and exit codes

`key-blocked` and `needs-allow-repeat` SHALL stop the run at once with exit code 2. `quota-cap` and
`likely-capped` are per file: the refused file is skipped and the run MAY go on to other files, but
it SHALL exit with code 2 at the end if any file was refused for either reason. Every refusal
message SHALL name the file.

#### Scenario: One capped file in a batch

- **WHEN** a run reaches a file with 15 counted attempts and later files are allowed
- **THEN** that file gets `quota-cap`, the later files are processed, and the run exits 2 at the end

### Requirement: Earlier unsuccessful attempts need --allow-repeat

When a file has an earlier counted attempt whose outcome isn't a verified success or `quota-429`, or
that has no outcome, a new attempt SHALL be refused unless `--allow-repeat` is passed. "Earlier"
means on an earlier line of `attempts.jsonl`, so a new reservation never counts against itself. A
refusal records `sent: false` with reason `needs-allow-repeat` and stops the run with exit code 2.
`--allow-repeat` never lifts the cap.

#### Scenario: First attempt for a file

- **WHEN** a file has no records and a first attempt is reserved
- **THEN** it isn't refused for `needs-allow-repeat`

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

A final fragment without a trailing newline is not a line: it's a write that didn't finish, so
nothing was sent for it. Reading SHALL ignore it, with a warning. The first append of a command
that holds the lock SHALL first truncate the file back to its last newline, with a warning giving
the fragment's length, so the new record never lands on the fragment. Any other line that isn't a
valid record SHALL stop the command with exit code 2, without changing the ledger.

#### Scenario: Torn final line, read

- **WHEN** the last line of `attempts.jsonl` has no trailing newline and the command only reads
- **THEN** the command warns, ignores that fragment, and continues, leaving the file unchanged

#### Scenario: Append after a torn line

- **WHEN** the last line has no trailing newline and a command with the lock appends a record
- **THEN** the fragment is removed, the file ends in a newline, the new record is its own complete
  line, and a later read finds no corrupt line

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

### Requirement: Interrupted downloads

On SIGINT or SIGTERM during a download, the runner SHALL abort the request, delete the partial
file, append an outcome with `sent: true` and result `aborted`, release the lock, and exit with code 2. A second signal SHALL exit at once without waiting. An attempt left with no outcome counts and
needs `--allow-repeat`, like any other unresolved attempt.

#### Scenario: Interrupt mid-download

- **WHEN** SIGINT arrives while a download is in flight
- **THEN** the ledger gains an `aborted` outcome for that reservation, the lock is gone, and the
  process exits 2

#### Scenario: Second signal

- **WHEN** a second signal arrives before the outcome is written
- **THEN** the process exits at once, the reservation has no outcome, and it counts as unresolved

### Requirement: Atomic stale-lock takeover

A takeover SHALL first rename the stale lock to a name unique to the taker, so only one starter
wins. A starter that loses the rename SHALL re-read the lock and report it busy. After the rename,
the taker SHALL check that the moved file is the holder it judged stale, and if it isn't, restore it
and report busy.

#### Scenario: Two starters find a stale lock

- **WHEN** two runners both see a stale lock and try to take it over
- **THEN** exactly one holds the lock afterward, and the other exits 2 (or waits) naming that holder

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

`patent-fetch ledger import <path>` SHALL add every record from another `attempts.jsonl` whose
`(id, type)` pair isn't already in the ledger, and SHALL NOT change or drop existing records. The
type is part of the key because a `reserve` and its `outcome` share an `id`. Importing the same
source twice SHALL add nothing the second time. A file's count SHALL never go down because of an
import.

#### Scenario: Outcomes are imported

- **WHEN** a ledger holding only a `reserve` with id `x.1` imports a source holding the `reserve`
  and the `outcome` for `x.1`
- **THEN** exactly the `outcome` is added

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

# download-ledger Specification

## Purpose

Optionally keeps our own count of ODP download attempts per file and per API key label. ODP doesn't
report usage, so when the ledger is on, this count is the only guard on the 20-downloads-a-year
quota. The ledger is off unless asked for.

## Requirements

### Requirement: The ledger is off unless enabled

A command that sends download requests SHALL use the ledger only when a ledger directory is given
with `--ledger-dir` or `PATENT_FETCH_LEDGER_DIR`. The flag wins over the variable, and
`--no-ledger` turns the ledger off for one run. While off, such a command SHALL read and write no
ledger files, take no lock, and apply no cap or block, and it SHALL print one line on stderr saying
that per-file quota isn't tracked.

#### Scenario: Default is off

- **WHEN** a command that sends downloads runs with no `--ledger-dir` and no
  `PATENT_FETCH_LEDGER_DIR`
- **THEN** it creates and reads no ledger files, and prints one stderr line that quota isn't tracked

#### Scenario: Enabled by environment

- **WHEN** `PATENT_FETCH_LEDGER_DIR` is set and no flag is given
- **THEN** the ledger is on, in that directory

#### Scenario: Turned off for one run

- **WHEN** `PATENT_FETCH_LEDGER_DIR` is set and the run passes `--no-ledger`
- **THEN** the ledger is off for that run

### Requirement: Ledger location

When on, the ledger SHALL live in `<ledger-dir>/<source>/<key-label>/`, holding one
`attempts.<host>.jsonl` for each host and, while a runner holds it, `ledger.<host>.lock`. A `ledger`
subcommand with no ledger directory SHALL exit 1 with an error that starts `--ledger-dir:`.

#### Scenario: Location

- **WHEN** `patent-fetch ledger init --ledger-dir ./l --host studio` runs
- **THEN** it creates `./l/uspto/default/attempts.studio.jsonl`

#### Scenario: No directory

- **WHEN** `patent-fetch ledger status` runs with no flag and no environment variable
- **THEN** it exits 1 with an error starting `--ledger-dir:`

### Requirement: Sources and labels

`--source` SHALL default to `uspto` and name the data source whose rules apply: the cap, count
window, reset time, quota-hit detection, and manual link. `--key-label` SHALL default to `default`
and name the account or API key without being derived from it. Different sources or labels SHALL be
separate ledgers. An unknown source SHALL be a usage error starting `--source:`.

#### Scenario: Separate labels are separate ledgers

- **WHEN** attempts are recorded under `--key-label a`
- **THEN** `ledger status --key-label b` doesn't count them

#### Scenario: Separate sources are separate ledgers

- **WHEN** attempts are recorded under `--source uspto`
- **THEN** another source's directory doesn't count them, even for the same file name

#### Scenario: Unknown source

- **WHEN** `--source nowhere` is passed
- **THEN** it exits 1 with an error starting `--source:`

### Requirement: Host name

Each machine SHALL have a host name of lowercase letters, digits, and hyphens, up to 63 characters,
chosen at `ledger init` and saved as `patent-fetch/host` under `$XDG_STATE_HOME`, or
`~/.local/state` when that is unset, never in the ledger directory. `--host` or `PATENT_FETCH_HOST`
SHALL override the saved name for a run. Except for `ledger init` and `ledger status`, a ledger
command with no name SHALL stop, saying to run `ledger init`.

#### Scenario: Name not in the ledger directory

- **WHEN** `ledger init` saves a host name
- **THEN** the saved file is outside the ledger directory

#### Scenario: Override

- **WHEN** `--host ci-1` is passed
- **THEN** records go to `attempts.ci-1.jsonl`

#### Scenario: No name yet

- **WHEN** `ledger unblock` runs with no saved name and no override
- **THEN** it exits 2, saying to run `ledger init`

#### Scenario: Status without a name

- **WHEN** `ledger status` runs with no saved name and no override
- **THEN** it reports counts, flags every host whose last record is under 10 minutes old, and
  exits 0

### Requirement: Choosing a host name at init

On a terminal, `ledger init` SHALL list the host names already in the ledger directory and ask the
user to confirm a suggestion (the saved name, else the sanitized lowercase hostname) or enter
another. It SHALL refuse a name that already has a file there unless it is this machine's saved
name. Without a terminal, `--host` SHALL be required, and the same check applies. A missing or
taken `--host` SHALL be a usage error starting `--host:`.

#### Scenario: Confirm the suggestion

- **WHEN** `ledger init` runs on a terminal with no other hosts, and the user accepts `studio`
- **THEN** it saves `studio` and creates `attempts.studio.jsonl`

#### Scenario: Second machine with the same hostname

- **WHEN** the directory already holds `attempts.macbook-pro.jsonl` from another machine and
  `ledger init` runs here, where the suggestion is also `macbook-pro`
- **THEN** it lists `macbook-pro` as taken, refuses that name, and asks again

#### Scenario: No terminal

- **WHEN** `ledger init` runs with no terminal and no `--host`
- **THEN** it exits 1 with an error starting `--host:`

### Requirement: A missing ledger is never zero

When the ledger is on, a command that would send a download request SHALL stop with exit code 2
when this host's `attempts.<host>.jsonl` is missing, even if other hosts' files exist. It SHALL
NOT create the file itself or treat a missing ledger as zero attempts. Only `ledger init` creates
this host's file.

#### Scenario: Download with no ledger file

- **WHEN** the ledger is on and this host's file is missing
- **THEN** it sends nothing, names the missing path, and exits 2

#### Scenario: New machine, existing ledger

- **WHEN** the directory holds another host's file and `ledger init` runs here
- **THEN** it creates this host's file and leaves the other file unchanged

#### Scenario: Init refuses to overwrite

- **WHEN** `ledger init` runs and this host's file already exists
- **THEN** it leaves the file unchanged and exits 2

### Requirement: Append-only attempt records

Each `attempts.<host>.jsonl` SHALL hold one JSON record per line, each with an `id` that is
unique for its type. A `reserve` record starts an attempt for a file. An `outcome` record with the
same `id` says whether a request was sent and how it ended. `block` and `unblock` records apply to
the whole key, not a file. A `bad` record names a remote store's copy that failed its checks. A host
SHALL append only to its own file, and existing lines SHALL NOT be rewritten or removed.

#### Scenario: An attempt that is sent

- **WHEN** an attempt is reserved and its request is sent and completes
- **THEN** this host's file gains one `reserve` line and one `outcome` line with `sent: true`, and
  no earlier line changes

#### Scenario: Other hosts' files untouched

- **WHEN** this host appends a record
- **THEN** every other host's file is unchanged

### Requirement: Reservations name the file and its listing path

Each `reserve` record SHALL hold `file`, as `<product>/<fileName>`, which is what counts are kept
by. It SHALL also hold `path`, the listing's file path under the product, including any year
folder, with no host or query string.

#### Scenario: Year folder kept

- **WHEN** a file listed at `.../products/files/PTGRAPS/1986/pftaps19860624_wk25.zip` is reserved
- **THEN** the record has `file` `PTGRAPS/pftaps19860624_wk25.zip` and `path`
  `PTGRAPS/1986/pftaps19860624_wk25.zip`

### Requirement: Record before send

When the ledger is on, a download request SHALL NOT be sent until its `reserve` record has been
appended and flushed to disk, and the count that includes it allows the request.

#### Scenario: Crash after reserving

- **WHEN** a runner reserves an attempt and exits before writing an outcome
- **THEN** the `reserve` line is on disk with no matching `outcome`

### Requirement: Timestamps

Every record's `at` SHALL be UTC in the form `YYYY-MM-DDTHH:mm:ss.sssZ`, always 24 characters,
with milliseconds and a literal `Z`, so a plain string sort is chronological. Any other form,
including a numeric offset, SHALL make the record invalid. An append SHALL write the later of the
current time and the last `at` in this host's file, so times never go backward within a file.

#### Scenario: Valid timestamp

- **WHEN** a record has `at` `2026-11-15T09:30:12.310Z`
- **THEN** it is valid

#### Scenario: Offset rejected

- **WHEN** a record has `at` `2026-11-15T10:30:12.310+01:00`, or no milliseconds
- **THEN** it is invalid, and the command exits 2 naming the file and line number

#### Scenario: Clock stepped back

- **WHEN** the clock is earlier than the last `at` in this host's file and a record is appended
- **THEN** the new record's `at` equals that last `at`

### Requirement: Reads take the union of all hosts

Counting, blocking, and status SHALL read every `attempts.*.jsonl` in the ledger's directory and
take the union. A record whose `(id, type)` appears in more than one file SHALL count once. Records
SHALL be ordered by `at`, then host name (from the file name), then line number.

#### Scenario: Two hosts

- **WHEN** host `a` has 2 attempts for a file and host `b` has 3
- **THEN** the file's count is 5

#### Scenario: Duplicate copies count once

- **WHEN** the same `reserve` and `outcome` lines appear in two files
- **THEN** they count once

#### Scenario: Same time, different hosts

- **WHEN** two records have the same `at`
- **THEN** the one from the host name that sorts first is earlier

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
at the cap gets `quota-cap` and its manual download link whenever the key isn't blocked.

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
means before the new reservation in the union order, so a new reservation never counts against
itself. A refusal records `sent: false` with reason `needs-allow-repeat` and stops the run with exit
code 2. `--allow-repeat` never lifts the cap.

#### Scenario: First attempt for a file

- **WHEN** a file has no records and a first attempt is reserved
- **THEN** it isn't refused for `needs-allow-repeat`

#### Scenario: Retry after a crash

- **WHEN** a file has an unresolved reservation and a run without `--allow-repeat` reaches it
- **THEN** no request is sent and the run exits 2, naming the file

#### Scenario: Unresolved attempt from another host

- **WHEN** another host's file holds an unresolved reservation for the file, dated earlier
- **THEN** a run without `--allow-repeat` is refused with `needs-allow-repeat`

#### Scenario: A 429 doesn't need --allow-repeat

- **WHEN** a file's only earlier attempt has result `quota-429` and the key isn't blocked
- **THEN** a new attempt for it may be sent without `--allow-repeat`

#### Scenario: Allowed repeat still capped

- **WHEN** `--allow-repeat` is passed for a file with 15 counted attempts
- **THEN** the attempt is refused with reason `quota-cap`

### Requirement: An HTTP 429 stops the run and blocks the key

Any HTTP 429 from ODP SHALL stop the run with exit code 2 and no retry, whether or not the ledger
is on. When the ledger is on, a download's 429 SHALL be recorded as an outcome with `sent: true`
and result `quota-429`, and a 429 on any other call as a `block` record. The 429 SHALL count toward
the file's cap like any sent attempt.

#### Scenario: 429 on a download

- **WHEN** the ledger is on and a download request gets HTTP 429
- **THEN** its outcome is `sent: true` with result `quota-429`, no other request is sent, and the
  run exits 2

#### Scenario: 429 on a listing call

- **WHEN** the ledger is on and a listing call gets HTTP 429 during a run
- **THEN** a `block` record is appended, no other request is sent, and the run exits 2

#### Scenario: 429 with the ledger off

- **WHEN** the ledger is off and a download request gets HTTP 429
- **THEN** no other request is sent, nothing is recorded, and the run exits 2

### Requirement: Blocked until the weekly reset

The key SHALL be blocked while its latest `quota-429` outcome or `block` record is later than its
latest `unblock` record and the current time is before the first Sunday 00:00 UTC after that 429.
While blocked, every new reservation SHALL get an outcome with `sent: false` and reason
`key-blocked`, send nothing, and exit 2.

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

#### Scenario: Block seen from another host

- **WHEN** host `a` recorded a 429 and host `b` has pulled `a`'s file
- **THEN** host `b` is blocked too, until the same reset or an `unblock`

### Requirement: Blocked message

A `key-blocked` message SHALL name the refused file and give the time the block lifts. When the
block came from a download's 429, it SHALL also say that the 429 may mean that file's yearly cap
and print that file's manual download link.

#### Scenario: Block from a download's 429

- **WHEN** the block came from a `quota-429` for `PTGRXML/ipg240102.zip`
- **THEN** the message names the refused file, says the 429 may mean the yearly cap of
  `PTGRXML/ipg240102.zip`, and prints that file's manual link

#### Scenario: Block from a listing call

- **WHEN** the block came from a `block` record for a listing call
- **THEN** the message names the refused file and when the block lifts, with no manual link

### Requirement: Probably capped after repeated 429s

A file with `quota-429` outcomes inside the count window, in two different reset weeks, SHALL be
refused with an outcome of
`sent: false` and reason `likely-capped`, unless `--allow-repeat` is passed. The message SHALL
include its manual download link.

#### Scenario: Second week's 429

- **WHEN** a file got a `quota-429` in each of two different reset weeks and a run without
  `--allow-repeat` reaches it
- **THEN** no request is sent, the outcome reason is `likely-capped`, and its manual link is
  printed

### Requirement: Unblock command

`patent-fetch ledger unblock` SHALL take the lock, append an `unblock` record to this host's file,
and exit 0. It SHALL exit 0 with a note, appending nothing, when the key isn't blocked.

#### Scenario: Unblock a blocked key

- **WHEN** `ledger unblock` runs while the key is blocked
- **THEN** an `unblock` record is appended and the next reservation isn't refused for `key-blocked`

### Requirement: Torn and malformed lines

A final fragment without a trailing newline is not a line: it's a write that didn't finish, so
nothing was sent for it. Reading SHALL ignore it in any host's file, with a warning. The first
append to this host's file SHALL first truncate it back to its last newline, with a warning giving
the fragment's length. Any other line that isn't a valid record SHALL stop the command with exit
code 2, naming the file and line, without changing any file.

#### Scenario: Torn final line, read

- **WHEN** the last line of a host's file has no trailing newline and the command only reads
- **THEN** the command warns, ignores that fragment, and continues, leaving the file unchanged

#### Scenario: Append after a torn line

- **WHEN** this host's file ends without a newline and a command with the lock appends a record
- **THEN** the fragment is removed, the file ends in a newline, the new record is its own complete
  line, and a later read finds no corrupt line

#### Scenario: Corrupt line in the middle

- **WHEN** a line other than the last isn't valid JSON or isn't a valid record
- **THEN** the command exits 2 and names the file and line number

### Requirement: No secrets in records

Ledger records SHALL NOT contain the API key, or the query string of any signed URL. Before each
write, the ledger SHALL read the key from the environment variable the source's policy names,
`USPTO_API_KEY` for `uspto`, and refuse to write a line that contains its value, or a URL with a
query string.

#### Scenario: Key never written

- **WHEN** any record is appended while the key is set in the environment
- **THEN** the key's value doesn't appear in any ledger file

#### Scenario: A line holding the key is refused

- **WHEN** `USPTO_API_KEY` is set and a record's `detail` contains its value
- **THEN** nothing is written, and the command fails naming the guard, not the key

#### Scenario: A line holding a signed URL is refused

- **WHEN** a record's `detail` contains a URL with a query string, such as a signed download link
- **THEN** nothing is written, and the command fails naming the guard, not the URL

### Requirement: One runner per host

A command that appends to this host's file SHALL first create `ledger.<host>.lock` exclusively,
holding the runner's pid, hostname, run id, and start time. It SHALL remove the lock on exit,
including after an error or an interrupt. In this change that command is `ledger unblock`.
`ledger init` creates an empty file and takes no lock. `ledger status` SHALL read without the lock.

#### Scenario: Lock released after an error

- **WHEN** a command holding the lock fails
- **THEN** the lock file no longer exists after it exits

#### Scenario: Status while locked

- **WHEN** another runner holds the lock
- **THEN** `ledger status` still reports counts and exits 0

### Requirement: Busy lock stops by default

When the lock is held, `--on-busy stop`, the default, SHALL exit with code 2 and name the holder.
`--on-busy wait` SHALL retry until `--wait-max` (default `30m`) has passed, then exit 2.

#### Scenario: Busy, default

- **WHEN** a ledger-writing command starts while another live runner holds the lock
- **THEN** it exits 2, naming the holder's hostname, pid, and start time

#### Scenario: Busy, waiting

- **WHEN** `--on-busy wait --wait-max 1m` is passed and the holder releases the lock within a minute
- **THEN** the command takes the lock and continues

### Requirement: Stale locks

A lock whose hostname is this machine's and whose pid is no longer running SHALL be taken over,
with a warning naming the old holder. A lock naming another hostname SHALL be treated as busy.
`patent-fetch ledger unlock` SHALL remove this host's lock by hand.

#### Scenario: Holder died

- **WHEN** the lock names this machine's hostname and a pid that isn't running
- **THEN** the new runner replaces the lock, warns, and continues

#### Scenario: Lock from another machine

- **WHEN** the lock names another hostname
- **THEN** it's treated as busy, whatever its pid

### Requirement: Atomic stale-lock takeover

A takeover SHALL first rename the stale lock to a name unique to the taker, so only one starter
wins. A starter that loses the rename SHALL re-read the lock and report it busy. After the rename,
the taker SHALL check that the moved file is the holder it judged stale, and if it isn't, restore it
and report busy.

#### Scenario: Two starters find a stale lock

- **WHEN** two runners both see a stale lock and try to take it over
- **THEN** exactly one holds the lock afterward, and the other exits 2 (or waits) naming that holder

### Requirement: Interrupted downloads

When the ledger is on and a second SIGINT or a SIGTERM aborts downloads, the runner SHALL, for each
one in flight, delete the partial file and append an outcome with `sent: true` and result
`aborted`, then release the lock and exit 2. After one SIGINT, downloads finish and record as
usual. A signal after the abort SHALL exit at once, leaving the attempt unresolved.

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

### Requirement: Ledger status

`patent-fetch ledger status` SHALL print, for each file with records, its count, the date of its
last attempt, whether it has an unresolved reservation, and, for a file at the cap or probably
capped, its manual download link. When the key is blocked, it SHALL first print the time of the 429
and when the block lifts. `ledger status <product>/<file>` SHALL print that file's records.
`--json` SHALL print the same data as JSON.

#### Scenario: Status of one file

- **WHEN** `ledger status PTGRXML/x.zip` runs for a file with two counted attempts
- **THEN** it prints both records and a count of 2

#### Scenario: Status while blocked

- **WHEN** `ledger status` runs while the key is blocked
- **THEN** it prints the 429's time and the Sunday 00:00 UTC when the block lifts, and exits 0

#### Scenario: Capped file shows its link

- **WHEN** `ledger status` runs and a file has 15 counted attempts
- **THEN** that file's row includes its manual download link

### Requirement: Status shows each host's last record

`ledger status` SHALL print, for each host with a file, the time of that host's last record and its
age in days, so a stale copy of another host's data is visible. It can't see work that hasn't been
synced, so it SHALL say "last record", not "synced".

#### Scenario: Last record per host

- **WHEN** host `studio`'s last record is 9 days old
- **THEN** `ledger status` prints that host with its last record time and an age of 9 days

### Requirement: Odd file names are read with a warning

A file in the ledger's directory that matches `attempts.*.jsonl` SHALL be read even when the part
between the dots isn't a valid host name, such as a sync service's "conflicted copy". Reading SHALL
warn, naming the file. It SHALL NOT skip the file or stop, because the file holds real attempts.

#### Scenario: Conflicted copy

- **WHEN** the directory holds `attempts.studio (conflicted copy 2026-11-15).jsonl` with valid
  records
- **THEN** its attempts count, and a warning names the file

### Requirement: Warn when another host is recently active

A command that would send downloads SHALL print a warning, and continue, when another host's last
record is less than 10 minutes old. `ledger status` SHALL flag such a host the same way.

#### Scenario: Another host wrote a minute ago

- **WHEN** another host's last record is 1 minute old and a download run starts
- **THEN** a warning names that host and its last record time, and the run continues

#### Scenario: Another host is quiet

- **WHEN** every other host's last record is over 10 minutes old
- **THEN** no warning is printed

### Requirement: Attempts from elsewhere

Any `attempts.<name>.jsonl` in the ledger's directory SHALL be read like a host's file, whoever
wrote it, as long as its lines are valid records. There is no import command: attempts recorded
elsewhere are brought in by writing records in this format to such a file. No host appends to a
file that isn't its own.

#### Scenario: A hand-placed file counts

- **WHEN** `attempts.backup.jsonl` holds a valid `reserve` and `outcome` for a file and is copied
  into the directory
- **THEN** that file's count includes it, and no host appends to it

### Requirement: Bad remote copies

When a copy pulled from a remote store fails its checks, a download run with the ledger on SHALL
append a `bad` record holding the store's `location`, the file's store `path`, the object's `etag`,
the `reason`, and a `detail` line. Download runs, `--check` included, SHALL read every host's `bad`
records, and treat a copy at the same location and path with the same ETag as `bad` for the latest
record's reason. A copy with another ETag SHALL NOT be affected.

#### Scenario: Recorded once

- **WHEN** a run pulls `uspto/ptgrxml/2024/ipg240102.zip` from `s3://patents/raw` and its sha256
  doesn't match its record
- **THEN** this host's file gains one `bad` line with `location` `s3://patents/raw`, that `path`,
  the object's `etag`, and `reason` `sha256`

#### Scenario: Read by another host

- **WHEN** host `a` recorded a `bad` copy and host `b` runs `download --check` over that file while
  the object's ETag is unchanged
- **THEN** host `b` reports it `bad` with the recorded reason and makes no `get`

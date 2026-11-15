# Proposal

## Why

Each ODP bulk file allows 20 downloads per API key per year, and a spent download can't be undone.
ODP has no endpoint that reports usage, so our own ledger is the only count. It has to exist, and be
specified, before the download pipeline (`add-file-stores`) and before any live USPTO download. It's
optional: a user who doesn't want one runs without it.

## What Changes

- **The ledger is off by default.** It's on only when a ledger directory is given (`--ledger-dir` or
  `PATENT_FETCH_LEDGER_DIR`), and `--no-ledger` turns it off for a run. With it off, a download run
  tracks nothing, applies no cap, and prints one stderr line saying so. A 429 still stops the run.
- A download ledger on local disk, one directory per source and API key label
  (`<ledger-dir>/<source>/<key-label>/`, with `--source` defaulting to `uspto`), holding one append-only file per
  host (`attempts.<host>.jsonl`). A host appends only to its own file, and reads take the union of
  all of them. So the directory can live in a git repo shared by machines that take turns, with no
  merge conflicts. Each attempt is written and flushed to disk before the request is sent.
- A host name is chosen once per machine at `ledger init`: it lists the names already in the ledger
  directory and asks the user to confirm a suggestion or pick another. It's kept outside the ledger
  directory. Hostnames needn't be unique, so the tool never relies on the machine's hostname alone.
- Timestamps are UTC, `YYYY-MM-DDTHH:mm:ss.sssZ`, validated on read. An append never writes a time
  earlier than the last one in the file.
- Everything specific to USPTO's Open Data Portal (the cap, count window, reset time, what counts
  as a quota hit, the manual link, and the API key's variable) sits behind one policy module chosen
  by `--source`. Another
  country's system could add a policy without changing storage or counting.
- A file is refused once it has 15 counted attempts in the count window, which starts at the
  earlier of 365 days ago and Jan 1 00:00 UTC. That covers both a calendar-year and a rolling-year
  reading of "20 a year".
- An attempt with no recorded outcome (a crash between "recorded" and "sent") counts. A file with an
  earlier unsuccessful or unresolved attempt is refused unless `--allow-repeat` is passed.
- A lock file per host allows one runner at a time on this machine. A busy lock stops the run with
  exit code 2 by default (`--on-busy stop`). `--on-busy wait` waits up to `--wait-max`.
- With the ledger on, a missing host file stops any command that would send a download. It's never
  read as zero attempts. `patent-fetch ledger init` creates one.
- When the ledger refuses a file at the cap, it prints a manual download link on the USPTO website,
  for a person to fetch the file in a browser. It's the URL `list` prints as `webUrl`, and
  `ledger status` shows it for capped files. Its path (with the year folder) comes from the
  reservation, or from the `list` catalog for `PTGRAPS`, `PTGRXML`, and `APPXML` files.
- Any HTTP 429 stops the run. With the ledger on, it also blocks the key: the 429'd attempt is
  recorded as `quota-429`, nothing retries it, and every later send is refused until the next
  documented reset (Sunday 00:00 UTC) or a manual `ledger unblock`. `ledger status` shows the block
  and when it lifts. A file that gets a 429 in two different weeks is flagged as probably at its
  yearly cap, with its manual link.
- No record holds the API key. Before each write, the ledger reads `USPTO_API_KEY` (named by the
  USPTO policy) and refuses a line that contains its value.
- New commands: `ledger init`, `ledger status`, `ledger unlock`, and `ledger unblock`.
  `ledger status` also shows each host's last record, so a stale copy is visible. There's no import
  command: a file of valid records named `attempts.<name>.jsonl` placed in the directory is read
  like any host's.
- The record format and the way counting works are shaped so that an R2 backend can follow without
  a redesign (see design.md).

## Out of scope

- Any source other than `uspto`. What other offices' bulk systems and quotas look like is a research
  question, to settle when expansion is real.
- Concurrent runs on two machines. Per-host files make taking turns safe, not overlapping. Between
  syncs, a host can't see the other's attempts, so a file fetched on both can exceed the cap. The
  R2 follow-up is the fix.
- Running git or talking to a sync service. The tool never does, and ships no wrapper script or
  example repo. docs/ledger.md documents two ways to keep a ledger directory in sync, briefly.
- A `ledger link` command. `list` already prints every file's `webUrl`. If a lookup by file name
  is needed later, it goes on `list` (for example `list --file <name>`).
- An `open <file>` command that launches a browser on the file's `webUrl`. Possible future work,
  but launching a browser is platform-specific and brittle. It would spend one of the website's 8
  requests for that file, not the API key's 20.
- The R2 ledger backend, the cross-machine lease and its settings, and the sync from R2 to the disk
  mirror. These are planned in design.md as the follow-up change, after `add-file-stores`.
- The download command itself and the ODP request handling. This change provides the ledger that
  the download command uses.
- A configurable cap. 15 is fixed in this change.
- Counting our own usage of the weekly quotas. They cover metadata and File Wrapper calls, not
  bulk downloads, and the Manage API Key page already shows them. We only react to a 429.
- Telling the causes of a 429 apart. ODP sends no `Retry-After` or rate-limit headers to tell them
  by.
- Bringing a manually downloaded file into the tool (checking it against the listing's size and a
  hash, and recording it as a manual source). That belongs with adopting existing files, in
  `add-file-stores` or its own change.

## Capabilities

### New Capabilities

- `download-ledger`: whether the ledger is on; how download attempts are recorded per host, merged,
  counted, and capped per file and per API key label; how an HTTP 429 blocks the key until the
  weekly reset; the lock that allows one runner per host; the manual download link for a refused
  file; and the `ledger` commands to create, inspect, and unblock a ledger.

### Modified Capabilities

None.

## Impact

- New `lib/` code for the ledger, the lock, and `lib/ledger/run.mjs`, which wraps an attempt in
  the lock and signal handling for the download command to use. `ledger` commands join the CLI dispatch table
  that `add-list-command` added in `bin/patent-fetch.mjs`, with shared `--ledger-dir`,
  `--source`, `--key-label`, and `--host` flags. Exit codes are the ones it defined.
- Tests use the `node --test` setup from `add-list-command`.
- No new dependencies.
- `add-file-stores` design.md Open Question 1 is answered by this change and its R2 follow-up, and
  its spec's "the ledger allows it" now means "when the ledger is on".

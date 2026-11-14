# Proposal

## Why

Each ODP bulk file allows 20 downloads per API key per year, and a spent download can't be undone.
ODP has no endpoint that reports usage, so our own ledger is the only count. It has to exist, and be
specified, before the download pipeline (`add-file-stores`) and before any live USPTO download.

## What Changes

- A download ledger on local disk, one per API key label. Each attempt is an append-only record,
  written and flushed to disk before the request is sent.
- A file is refused once it has 15 counted attempts in the last 365 days. That covers both a
  calendar-year and a rolling-year reading of "20 a year".
- An attempt with no recorded outcome (a crash between "recorded" and "sent") counts. A file with an
  earlier unsuccessful or unresolved attempt is refused unless `--allow-repeat` is passed.
- A lock file allows one runner per ledger. A busy lock stops the run with exit code 2 by default
  (`--on-busy stop`). `--on-busy wait` waits up to `--wait-max`.
- A missing ledger stops any command that would send a download. It's never read as zero attempts.
  `patent-fetch ledger init` creates one.
- When the ledger refuses a file at the cap, it prints a manual download link on the USPTO website,
  for a person to fetch the file in a browser. It's the URL `list` prints as `webUrl`, and
  `ledger status` shows it for capped files. Its path (with the year folder) comes from the
  reservation, or from the `list` catalog for `PTGRAPS`, `PTGRXML`, and `APPXML` files.
- Any HTTP 429 blocks the key. The 429'd attempt is recorded as `quota-429`, the run stops, and
  nothing retries it. Every later send is refused until the next documented reset (Sunday 00:00
  UTC) or a manual `ledger unblock`. `ledger status` shows the block and when it lifts. A file that
  gets a 429 in two different weeks is flagged as probably at its yearly cap, with its manual link.
- New commands: `ledger init`, `ledger status`, `ledger import`, `ledger unlock`, and
  `ledger unblock`. Import does a union merge by record id, from another ledger or from the
  spike's `ledger.json`, so the spike's 31 downloads count.
- The record format and the way counting works are shaped so that an R2 backend can follow without
  a redesign (see design.md).

## Out of scope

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

- `download-ledger`: how download attempts are recorded, counted, and capped per file and per API
  key label; how an HTTP 429 blocks the key until the weekly reset; the lock that allows one runner per ledger; the manual download link for a refused
  file; and the `ledger` commands to create, inspect, merge, and unblock a ledger.

### Modified Capabilities

None.

## Impact

- New `lib/` code for the ledger and the lock. `ledger` commands join the CLI dispatch table
  that `add-list-command` added in `bin/patent-fetch.mjs`, with shared `--data-dir` and
  `--key-label` flags. Exit codes are the ones it defined.
- Tests use the `node --test` setup from `add-list-command`.
- No new dependencies.
- `add-file-stores` design.md Open Question 1 is answered by this change and its R2 follow-up.

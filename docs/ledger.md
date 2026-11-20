# The download ledger

ODP allows 20 downloads per bulk file per API key per year, and it doesn't report how many you've
used. The ledger keeps that count itself, so a download run doesn't spend a file's quota by
accident. It's **off by default**.

- Turn it on with `--ledger-dir <path>` or `PATENT_FETCH_LEDGER_DIR`. The flag wins. Every
  ledger command also takes `--env <path>` to read the variable from a `.env` file.
- `--no-ledger` turns it off for one run. With it off, a download run tracks nothing and says so
  on stderr. Any HTTP 429 still stops the run.

## Setup

Each machine appends only to its own file, and reads count every host's file:

```
<ledger-dir>/<source>/<key-label>/     # --source uspto, --key-label default
  attempts.studio.jsonl                # only "studio" appends here
  attempts.laptop.jsonl                # only "laptop" appends here
  ledger.studio.lock                   # while a run on "studio" holds it; don't commit
```

`--source` picks the data source whose rules apply (only `uspto` today). `--key-label` names the API
key or account, so two keys keep separate counts.

Before any other `ledger` command, `ledger init` creates this machine's file and chooses its host
name. On a terminal, it lists the names already in use and asks. Without one, pass `--host`. A name
is lowercase letters, digits, and hyphens, up to 63 characters, and must not be another host's.

The name is saved in `$XDG_STATE_HOME/patent-fetch/host` (default `~/.local/state`), never in the
ledger directory, since a synced or cloned directory would hand the same name to a second machine.
`--host` or `PATENT_FETCH_HOST` overrides it.

## Commands

```sh
export PATENT_FETCH_LEDGER_DIR=~/patent-ledger
patent-fetch ledger init                         # choose this machine's host name
patent-fetch ledger status                       # counts, blocks, and each host's last record
patent-fetch ledger status PTGRXML/ipg240102.zip # one file's records
patent-fetch ledger status --json
patent-fetch ledger unblock                      # lift a 429 block you know was a burst
patent-fetch ledger unlock                       # remove this host's lock after a crash
```

Exit codes: 0 ok, 1 usage or unexpected error, 2 stopped for you to act (a refusal, a block, a busy
lock, a missing or damaged ledger file). Run `patent-fetch ledger <command> --help` for each
command's flags.

## How attempts are counted

Every download is an **attempt**. It starts with a `reserve` record, written and flushed before any
request is sent, and ends with an `outcome` record. So a crash mid-download still leaves the attempt
on disk.

- **Window.** Attempts count from the earlier of 365 days ago and Jan 1 UTC. That covers both a
  rolling year and a calendar year, since ODP doesn't say which it uses.
- **Counted.** A reservation counts when it's in the window and wasn't refused. A refused attempt
  (`sent: false`) sent nothing, so it doesn't count. Everything else does: successes, failures,
  429s, aborted and stalled downloads, and reservations with no outcome.
- **Cap.** 15 counted attempts per file, below ODP's 20, to leave a margin.

## States

These are the words `ledger status` and refusal messages use.

| State                | Meaning                                                                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **verified success** | An outcome with `sent: true` and result `ok`: the file downloaded and passed its checks.                                               |
| **unresolved**       | A reservation with no outcome. The process died, or a third Ctrl-C exited at once. It counts, since a request may have gone.           |
| **capped**           | The file has 15 counted attempts in the window. Further downloads are refused.                                                         |
| **likely capped**    | The file got HTTP 429s in two different reset weeks within the window. A weekly reset didn't help, so it's probably at its yearly cap. |
| **blocked**          | An HTTP 429 blocks the whole key until the next Sunday 00:00 UTC, ODP's documented reset, or until `ledger unblock`.                   |

## Refusals

Before each download, the ledger checks these in order and refuses on the first that applies. A
refusal is recorded as an outcome with `sent: false` and the reason as its `result`.

| Reason               | When                                                                  | Effect          | What to do                                                                      |
| -------------------- | --------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------- |
| `key-blocked`        | The key is blocked by a 429.                                          | Stops the run.  | Wait for the reset, or `ledger unblock` if the 429 was a burst.                 |
| `quota-cap`          | The file is capped.                                                   | Skips the file. | Download it by hand from the manual link.                                       |
| `likely-capped`      | The file is likely capped.                                            | Skips the file. | Use the manual link, or pass `--allow-repeat` to try the API once more.         |
| `needs-allow-repeat` | An earlier counted attempt isn't a verified success or a `quota-429`. | Stops the run.  | Check what happened (`ledger status <file>`), then rerun with `--allow-repeat`. |

A skipped file lets the run go on to other files, and the run exits 2 at the end. A stop exits 2 at
once. The cap comes first, so a capped file always shows its manual link, even if it also has an
unresolved attempt.

`needs-allow-repeat` covers more than **unresolved**: an attempt that ended `http-error`, `html`,
`rejected`, `aborted`, or `stalled` needs it too. It's there so a failing file isn't retried in a loop that
burns its quota.

### Manual link

A capped or likely capped file's refusal, and its `ledger status` row, show its page on the ODP
website, the same `webUrl` that `list` prints. Download it there in a browser. The website allows
only a few tries per file, so use it sparingly. Save the file at its store path, and the next
`download` adopts it; see [downloads.md](downloads.md#downloading-a-capped-file-by-hand).

We don't think browser downloads count against the API key's quota. They work in a private window
with no sign-in, so the website can track the IP address at most, not the key. So the ledger doesn't
record them.

### HTTP 429

Any 429 stops the run. With the ledger on, it also blocks the key until the next Sunday 00:00 UTC.
A 429 can also mean a file has reached its yearly cap, which a weekly reset won't lift; two of them
in different weeks make the file likely capped. Only run `ledger unblock` when you know the cause
was a burst, such as another tool using the key at the same time.

## Record format

Each host's file is JSON Lines: one record per line, appended and never rewritten. Every record has
`v` (format version, `1`), `type`, `id`, and `at`, a UTC time as `YYYY-MM-DDTHH:mm:ss.sssZ`.

```jsonl
{"v":1,"type":"reserve","id":"20261102T091500Z-3f2a.1","at":"2026-11-02T09:15:00.120Z","file":"PTGRXML/ipg240102.zip","path":"PTGRXML/2024/ipg240102.zip","runId":"20261102T091500Z-3f2a","host":"studio","pid":4242}
{"v":1,"type":"outcome","id":"20261102T091500Z-3f2a.1","at":"2026-11-02T09:16:41.503Z","sent":true,"result":"ok","detail":{"status":200,"bytes":91833211}}
{"v":1,"type":"block","id":"20261102T091500Z-3f2a.b1","at":"2026-11-02T09:17:00.000Z","call":"listing","detail":{"status":429}}
{"v":1,"type":"unblock","id":"20261103T120000Z-0be1.u1","at":"2026-11-03T12:00:00.000Z"}
```

- **`reserve`** starts an attempt. `file` is `<product>/<fileName>`, what counts are kept by.
  `path` is the listing path, with the year folder the manual link needs. `runId` is a compact UTC
  time plus 4 random hex digits, and `id` is `<runId>.<seq>`. `host` and `pid` say who wrote it.
- **`outcome`** ends an attempt and shares its reservation's `id`. `sent` says whether a request
  went out. `detail` is optional non-secret facts, such as status codes, bytes, and sha256; URLs are
  stored without their query string.
- **`block`** records a 429 on a call that isn't a download, such as a listing, named by `call`.
  It blocks the key like a download's `quota-429`.
- **`unblock`** lifts the latest block, written by `ledger unblock`.

Outcome results:

| `sent`  | `result`         | Meaning                                                                               |
| ------- | ---------------- | ------------------------------------------------------------------------------------- |
| `true`  | `ok`             | Verified success.                                                                     |
| `true`  | `rejected`       | Downloaded, but failed the file checks.                                               |
| `true`  | `quota-429`      | HTTP 429. Blocks the key.                                                             |
| `true`  | `http-error`     | Another HTTP error, or the request failed.                                            |
| `true`  | `html`           | An HTML page came back instead of the file.                                           |
| `true`  | `aborted`        | Aborted by a second Ctrl-C or SIGTERM; the partial file is deleted.                   |
| `true`  | `stalled`        | No data for `--stall-timeout`; the partial file is deleted. `detail` names the `leg`. |
| `false` | a refusal reason | Refused; nothing was sent. See [Refusals](#refusals).                                 |

### How the files are read

- Reads take the union of every `attempts.*.jsonl`, ordered by (`at`, host, line). A record that
  appears twice, by `type` and `id`, is read once, so a copied file does no harm.
- A torn last line, from a crash mid-write, is skipped with a warning and trimmed before this host's
  next write. Any other bad line stops with exit 2, naming the file and line, before anything is
  appended.
- Times never go backward within one file: a record's `at` is the later of now and the file's last
  `at`.
- Before each write, a line containing the value of `USPTO_API_KEY`, or a URL with a query string
  (a signed link's credentials), is refused. A bug can't copy either into a file that may reach a
  git remote.

### Attempts from elsewhere

No import command is needed. Write the records, in this format, to `attempts.<name>.jsonl` in the
ledger's directory. It's read like any host's file, and no host appends to it.

## `ledger status`

`ledger status` reads without the lock, so it works while a run is going. It needs no host name;
with one, it leaves this host out of the "may be running now" check.

```
ledger /Users/me/patent-ledger/uspto/default, host studio
counting since 2025-11-15T05:59:18.483Z, cap 15 per file
BLOCKED: HTTP 429 at 2026-11-13T09:16:42.004Z (download of PTGRXML/ipg240109.zip); lifts at 2026-11-15T00:00:00.000Z, or run `patent-fetch ledger unblock`
hosts (last record, not last sync):
  laptop  last record 2026-11-10T08:00:00.000Z (4 days ago)
  studio  last record 2026-11-13T09:16:42.004Z (1 days ago)
files:
  APPXML/ipa240104.zip  1 counted, last 2026-11-10T08:00:00.000Z  unresolved
  PTGRXML/ipg240102.zip  1 counted, last 2026-11-02T09:15:00.120Z
  PTGRXML/ipg240109.zip  2 counted, last 2026-11-13T09:16:41.610Z  likely capped  https://data.uspto.gov/ui/datasets/products/files/PTGRXML/2024/ipg240109.zip
```

- The header names the ledger's directory, this machine's host name (or `(none)`), and the window.
- `BLOCKED` appears only while the key is blocked.
- **hosts:** each host file's last record. That's when the host last wrote, not when you last
  synced it. A host other than this one whose last record is under 10 minutes old is flagged "may
  be running now".
- **files:** each file with a reservation, its counted attempts, its latest reservation, and its
  states. A capped or likely capped file ends with its manual link.

With `<product>/<file>`, it shows only that file's row, then its `reserve` and `outcome` records
in order.

### `--json`

The same report as one JSON object on stdout:

```json
{
  "ledger": "/Users/me/patent-ledger/uspto/default",
  "host": "studio",
  "now": "2026-11-14T05:59:18.561Z",
  "windowStart": "2025-11-14T05:59:18.561Z",
  "cap": 15,
  "block": {
    "blocked": true,
    "at": "2026-11-13T09:16:42.004Z",
    "lifts": "2026-11-15T00:00:00.000Z",
    "call": "download",
    "file": "PTGRXML/ipg240109.zip",
    "path": "PTGRXML/2024/ipg240109.zip"
  },
  "hosts": [
    { "host": "laptop", "lastAt": "2026-11-10T08:00:00.000Z", "ageDays": 4, "recent": false }
  ],
  "files": [
    {
      "file": "PTGRXML/ipg240109.zip",
      "count": 2,
      "lastAttempt": "2026-11-13T09:16:41.610Z",
      "unresolved": false,
      "capped": false,
      "likelyCapped": true,
      "link": "https://data.uspto.gov/ui/datasets/products/files/PTGRXML/2024/ipg240109.zip"
    }
  ]
}
```

| Field         | Meaning                                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `ledger`      | The ledger's directory, `<ledger-dir>/<source>/<key-label>`.                                                                               |
| `host`        | This machine's host name, or `null`.                                                                                                       |
| `now`         | When the report was made.                                                                                                                  |
| `windowStart` | Where counting starts.                                                                                                                     |
| `cap`         | Counted attempts allowed per file.                                                                                                         |
| `block`       | `{"blocked": false}`, or the latest quota hit: `at`, when it `lifts`, and the `call` (`download` adds its `file` and `path`).              |
| `hosts`       | Each host's `lastAt` (`null` for an empty file), `ageDays` since, and `recent` (another host, under 10 minutes ago).                       |
| `files`       | Each file's `count`, `lastAttempt`, `unresolved`, `capped`, `likelyCapped`, and the manual `link` (`null` unless capped or likely capped). |
| `records`     | Only with `<product>/<file>`: that file's `reserve` and `outcome` records, as stored.                                                      |

## Locks

A run takes this host's lock, `ledger.<host>.lock`, so only one patent-fetch on a machine writes at
a time. A second run stops with exit 2 and names the holder, or with `--on-busy wait` waits up to
`--wait-max` (default 30m). A lock whose process is gone from this machine is taken over with a
warning. `ledger unlock` removes it by hand; use it only when no patent-fetch is running here.

On the first Ctrl-C, a run lets the download in flight finish and record its outcome, releases the
lock, and exits 2. On a second Ctrl-C or a SIGTERM, it aborts the request, deletes the partial file,
records `aborted`, releases the lock, and exits 2. A signal after that exits at once and leaves the
attempt unresolved. See [downloads.md](downloads.md#stopping-and-resuming-a-run).

## More than one machine

Machines can take turns, syncing between runs. They can't run at the same time: until a sync,
neither sees the other's attempts, so a file could pass the cap. A run warns when another host wrote
a record under 10 minutes ago.

### Keeping the ledger in sync

patent-fetch never syncs anything itself. Use either of these, one machine at a time:

- **A shared network file service** (Dropbox, iCloud Drive, and the like). Point `--ledger-dir` at
  a synced folder and keep it available offline. Per-host files mean no conflicted copies. For
  history, snapshot it with git from one machine only, with the `.git` directory outside the synced
  folder (`core.worktree`), and never pull into it.
- **A git checkout** of a private repo. Pull before a run, then commit and push after it, even
  after a stop, so the other machine sees any 429. Each machine writes only its own file, so pulls
  don't conflict. Put `ledger.*.lock*` in `.gitignore`.

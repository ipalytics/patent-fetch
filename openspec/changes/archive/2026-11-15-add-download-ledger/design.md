# Design

## Context

See proposal.md for why. This builds on `add-list-command`: its CLI dispatch table, exit codes,
`lib/urls.mjs`, and `node --test` setup. ODP terms allow only one API call at a time per key. So two runners can't share a key
safely, even if their counts are perfect.

## Goals / Non-Goals

**Goals:**

- With the ledger on, no path can send a request without a durable record of it that any later
  count will see.
- Off means off: with the ledger off, nothing is read, written, or locked.
- Safe to keep in a git repo shared by machines that take turns, with no merge conflicts.
- One record model that works on disk now and on R2 later, with only the storage calls changing.
- A ledger that can't lose history through a bad rewrite.

**Non-Goals:**

- Fencing the ODP request itself. No storage primitive can do that, because ODP doesn't check a
  token. The lock (later the lease) covers concurrency. The order of writes and reads covers the
  count.
- Compaction or snapshots. The ledger stays small: about 4,100 files at a few lines each.
- Safe overlapping runs on two machines. The files merge cleanly, but a host can't see the other's
  unsynced attempts, so the cap can be exceeded in between. See "Taking turns across machines".

## Decisions

### Optional, off by default

The ledger is on only when a directory is given: `--ledger-dir <path>` or `PATENT_FETCH_LEDGER_DIR`,
with the flag winning and `--no-ledger` turning it off for one run. There's no default directory,
so a stray `./data` never becomes a ledger by accident. The `ledger` subcommands need a directory
and exit 1 with `--ledger-dir: required` without one.

With the ledger off, a download run reads and writes no ledger files, takes no lock, and applies no
cap or block. It prints one stderr line, such as `patent-fetch: ledger off; per-file quota is not
tracked`, so a user who forgot to enable it isn't silent about it. One protection doesn't depend on
the ledger: any 429 stops the run, since that's the download command's rule and needs no history.

The cost of off-by-default is that a spent download can't be undone, so a run with no ledger can
send a 16th request for a file. We accept that, because the ledger is the user's choice. The notice
and the 429 stop are the safety net, and `add-file-stores` still avoids requests for files already
held.

### One file per host

Each machine appends only to its own `attempts.<host>.jsonl`, and reads take the union of every
`attempts.*.jsonl` in the ledger's directory.

```
<ledger-dir>/<source>/<key-label>/
  attempts.laptop.jsonl         only the machine named "laptop" appends here
  attempts.studio.jsonl         only the machine named "studio" appends here
  attempts.backup.jsonl         copied in by hand, read like any other, never appended to
  ledger.<host>.lock            per host, not committed
```

- **Why:** one writer per file means git never conflicts, whichever order machines push and pull.
  The alternative, one shared file with each side's lines merged by hand, needs a conflict fix each
  time.
- **Files from elsewhere:** any valid `attempts.<name>.jsonl` placed in the directory counts, so
  there's no import command. Attempts recorded elsewhere come in by writing records in the format
  below to such a file. No host appends to a file that isn't its own.
- **Duplicates:** a record whose `(id, type)` is in two files counts once, so copying a file in
  under another name can't double a count. A reserve and its outcome share an `id`, so the type is
  part of the key.
- **Order:** records sort by `(at, host name from the file name, line number)`. Within a file, `at`
  never goes backward (see Timestamps), so line order is time order.
- **Foreign files:** a host never edits another host's file. If one ends in a torn fragment, it's
  ignored with a warning and not truncated. A bad line in the middle of any file stops the command.

### Taking turns across machines

Running on two machines at different times and syncing between is supported. Running at the same
time isn't.

- **What the union fixes:** after a pull, both machines hold every record, so both have the same
  counts, blocks, and unblocks. A 429 recorded on one blocks the other after a sync.
- **What it doesn't fix:** until then, a host can't see the other's attempts. If both fetch the same
  file before syncing, the ledger can't see the overlap. Say each is at 12: the merged count is 24,
  past ODP's 20. The cap of 15 only helps when the ledgers were synced before each send.
- **Why this is a small risk:** a file is normally downloaded once. If machine A downloads it and
  its copy reaches a store, machine B finds it there and never asks ODP (`add-file-stores`). The
  ledger matters for retries. The margin of 5 under 20 covers the occasional overlap, and running
  disjoint ranges on each machine avoids it.
- **Staleness:** `ledger status` prints each host's last record time and age. It can't see
  unpushed work, so it says how old the other hosts' data is, not whether it's synced.
- **Overlap warning:** a run that would send downloads warns, and continues, when another host's
  last record is under 10 minutes old, since another machine may be running. It's a hint, not a
  lock. It only helps when the sync is fast, as with a network file service.
- **Odd file names:** a file such as `attempts.studio (conflicted copy).jsonl` holds real attempts.
  It's read with a warning, not skipped and not fatal.
- **The fix for real concurrency** is the R2 backend below, where the count is read from shared
  storage before each send.

### Keeping a ledger directory in sync

Syncing is the user's job. The tool never runs git or talks to a sync service, and it ships no
wrapper script or example repo. docs/ledger.md documents two ways, in a few lines each, and says to
use one machine at a time in either.

- **A shared network file service (Dropbox, iCloud Drive, and the like):** point `--ledger-dir` at
  a folder the service syncs. Per-host files mean no conflicted copies. Keep the folder available
  offline, not online-only. For history, snapshot it with git from one machine only, with the git
  directory outside the synced folder (`core.worktree` pointing at it), and never pull into it. A
  `.git` inside a folder that two machines sync gets corrupted.
- **A git checkout:** make `--ledger-dir` a checkout of a private repo. Pull before a run, and
  commit and push after it, even after a stop, so the other machine sees a 429. Each machine writes
  only its own file, so a pull never conflicts. The `.gitignore` holds `ledger.*.lock*`.
- **Forgetting to push** is the weak spot of the git mode. A personal shell function that pulls,
  runs `patent-fetch`, then commits and pushes in all cases is the fix, kept in the user's own
  dotfiles or a gitignored `tmp-` file, not in this repo.

### Host name

A host name is lowercase letters, digits, and hyphens, up to 63 characters. The user chooses it
once per machine at `ledger init`, so file names are readable and stable (`attempts.studio.jsonl`).
It isn't derived from the machine's hostname at run time, because hostnames aren't unique (two Macs
can both be `MacBook-Pro`) and macOS changes its hostname with the network.

- **Choosing:** on a terminal, `init` lists the host names already in the ledger directory (from the
  `attempts.*.jsonl` files there) and asks the user to confirm a suggestion or type another. The
  suggestion is the saved name, else the sanitized lowercase hostname. It refuses a name that
  already has a file, unless that's this machine's saved name, in which case it says the ledger is
  already initialized and exits 2. Listing the existing names is what catches two machines both
  suggesting `macbook-pro`.
- **No terminal:** `--host` is required, and the same check applies. A missing or taken name is a
  usage error starting `--host:`.
- **Where it's kept:** `patent-fetch/host` under `$XDG_STATE_HOME`, or `~/.local/state`. It's one
  name for the machine and user, not one per ledger. It must not live in the ledger directory,
  because that directory may be in git, and a clone would hand the same name to a second machine.
- **Override:** `--host` or `PATENT_FETCH_HOST`, for containers and CI where there's no saved name.
- **No name yet:** a ledger command stops and says to run `ledger init`. `ledger status` is the
  exception: it only reads, so it runs without a name and flags every host whose last record is
  under 10 minutes old.
- **If the name is lost or changed:** a new name starts a new file. The union handles that, and the
  old file keeps counting.
- **Residual risk:** two machines that both accept the same suggestion before either pushes. They'd
  append to the same file, and git would report a conflict on it, which is visible. The fix is to
  keep both sides' lines and rename one machine's file. Counts and blocks still read correctly from
  the union, since a record's identity is its `(id, type)`, not its file name.
- **Prompt:** built-in `node:readline/promises`, no dependency.

### Timestamps

Every `at` is UTC in the form `YYYY-MM-DDTHH:mm:ss.sssZ`, which is what `Date.prototype.toISOString`
returns. That's chosen for portability:

- It's always 24 characters with a literal `Z`, so a plain string sort is chronological, and no
  time zone or locale is involved.
- It's validated strictly on read (a regular expression and a real date check). An offset such as
  `+01:00`, a missing `.sss`, or a missing `Z` is an invalid record, naming the file and line.
- An append writes the later of the current time and the last `at` in the host's file, so a clock
  stepped back never puts a file out of order.
- Across hosts, clock skew can misorder records by seconds. That only affects the "earlier attempt"
  check, and runs on different machines are far apart in time.
- A file written elsewhere must use this form too, or it fails validation naming the line.

### Append-only records, not a rewritten document

Each host file is append-only. Each line is a record, and merging copies is a union by
`(id, type)`. We considered three layouts:

| Layout                                                      | How                                                   | Why not                                                                                                         |
| ----------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| One document, CAS on every write (a single JSON file on R2) | Lease and attempts in one object                      | Every attempt rewrites ~1 MB. One bad write can drop history                                                    |
| Lease object + ledger object, both CAS                      | Write the ledger, then confirm the lease is unchanged | Still rewrites the whole document. CAS on one object doesn't fence the other, so it needs extra ordering anyway |
| **Lock or lease + append-only records** (chosen)            | One record per event, create-only                     | None for our size                                                                                               |

### Reserve, then count

```
 append reserve{id, file, at} + fsync
   --> key blocked by a 429 ? outcome{sent:false, key-blocked}, exit 2
   --> count(file) over the count window, minus sent:false   (includes this reservation)
   --> count > 15 ? outcome{sent:false, quota-cap}, skip the file, exit 2 at the end
   --> two quota-429s for this file in different weeks, no --allow-repeat ? outcome{sent:false, likely-capped}, skip the file, exit 2 at the end
   --> earlier attempt not ok and no --allow-repeat ? outcome{sent:false, needs-allow-repeat}, exit 2
   --> otherwise send, then outcome{sent:true, result}   (a 429 here: result quota-429, stop the run)
```

The cap comes before `likely-capped` and `needs-allow-repeat`, so a capped file shows its manual
link whenever the key isn't blocked. `key-blocked` and
`needs-allow-repeat` stop the run at once. `quota-cap` and `likely-capped` belong to one file, so
the run goes on with the rest of the batch and exits 2 at the end if any file was refused. A
capped file shouldn't stop a 4,100-file batch. Whether to continue is the download command's call,
and the ledger only reports the refusal.

"Earlier" in the `needs-allow-repeat` check means before the new reservation in the union order
(`at`, host name, line), so the new reservation never refuses itself, and an unresolved attempt on
another host counts as earlier when it's dated earlier.

Counting after the reservation, not before, keeps the cap correct even with no lock. Take two
runners reserving the same file. Each one's write finishes before its own count, so whichever
counts second sees both reservations. The worst case is that both refuse. On disk the lock already
rules this race out. The order matters for the R2 follow-up, where the cap must not depend on the
lease.

### Record format

```
{"v":1,"type":"reserve","id":"<runId>.<seq>","file":"PTGRXML/x.zip","path":"PTGRXML/2022/x.zip","at":"2026-11-15T09:30:12.310Z","runId":"...","host":"<host>","pid":123}
{"v":1,"type":"outcome","id":"<runId>.<seq>","at":"<ISO>","sent":true,"result":"ok","detail":{...}}
{"v":1,"type":"block","id":"<runId>.b<seq>","at":"<ISO>","call":"listing","detail":{...}}
{"v":1,"type":"unblock","id":"<runId>.u<seq>","at":"<ISO>"}
```

- **`file` and `path`:** counts are kept by `file` (`<product>/<fileName>`), which matches the
  ODP's per-file quota. `path` keeps the listing's year folder, which the manual
  link needs. For catalog products the year also comes from the file name, so `path` can be rebuilt.
- **`runId`:** a compact UTC timestamp plus 4 random hex digits. It sorts by time and won't
  collide in practice.
- **`result`:** for `sent: true`, one of `ok`, `rejected` (failed file checks), `quota-429`,
  `http-error`, `html`, or `aborted`. For `sent: false`, one of `quota-cap`, `needs-allow-repeat`,
  `key-blocked`, or `likely-capped`.
- **`block` and `unblock`:** key-level records, with no `file`. `block` is for a 429 on a call that
  isn't a download, such as a listing call, and `call` names that call. A download's 429 is its
  `quota-429` outcome.
- **"Verified success":** a `sent: true` outcome with `result: "ok"`.
- **`detail`:** non-secret facts only, such as status codes, timings, the redirect host, sha256,
  and bytes. URLs are stored without their query string.
- **Key guard:** before each write, the ledger reads the key from the variable the source's policy
  names (`USPTO_API_KEY` for ODP) and refuses a line that contains its value. A bug that copies a
  request header or URL into `detail` then fails loudly instead of reaching a git remote. The
  download command reads the same variable to make its requests.
- **`v`:** lets a later format be read alongside this one.

### Sources and the policy module

Today there's one data source, USPTO's Open Data Portal, but other countries' systems may differ in
whether there's a cap at all, the window, how a quota hit shows up, how a reset works, and what a
"file" is. Two cheap choices keep that open without building for it:

- **A source level in the path:** `<ledger-dir>/<source>/<key-label>/`, with `--source` defaulting to
  `uspto`. Nothing is on disk yet, so this costs a path segment now, where later it would mean
  moving files and renaming cloud keys. It also keeps one source's file names from colliding with
  another's. Records carry no `source` field, since the directory says it. `--key-label` names an
  account or API key, whichever the source uses. A `file` is `<product>/<fileName>`, read within its
  source.
- **One policy module per source:** `lib/ledger/policy/uspto.mjs` holds everything ODP-specific: the
  cap (15), the count window (next section), the reset time (Sunday 00:00 UTC), what counts as a
  quota hit (HTTP 429), the manual link, and the API key's variable (`USPTO_API_KEY`).
  `policyFor(source)` returns it, or a usage error for an
  unknown source. The counting, storage, lock, and host code call the policy and never mention ODP.
  A second source later adds a second policy file, with no change to the core. The result names
  `quota-429` and the `block` record are ODP's today, and a new source decides then whether to reuse
  them. Date math stays in `lib/dates.mjs`, which the policy calls.

Other sources are out of scope here. What other offices' bulk systems and quotas look like is a
research question, to settle when expansion is real.

### Year window: the earlier of 365 days ago and Jan 1

Whether ODP means a calendar year or a rolling year isn't documented. The window starts at the
earlier of `now - 365 days` and Jan 1 00:00 UTC of the current year, so it covers both readings and
the count is at least as high as either. Plain "365 days" falls short on Dec 31 of a leap year,
when Jan 1 is 365 days back and a reservation from then would still count against a calendar year.
A reservation dated exactly at the start counts. It uses the local clock, which is enough on one
machine. The window math and the reset math live in `lib/dates.mjs`.

### Cap fixed at 15

That's the agreed margin under 20. It covers attempts ODP may count that never reached a verified
outcome, such as a 302 whose signed URL then failed. A 429 is recorded and counted like any sent
attempt, since ODP may count it too. It's a constant in this change, not a setting.

### HTTP 429: stop, don't retry

ODP's API Rate Limits page lists three separate limits, and one status for
all of them:

| API                                       | Limit                                                                     | Reset            |
| ----------------------------------------- | ------------------------------------------------------------------------- | ---------------- |
| Metadata, including bulk product listings | 5M calls a week, all metadata APIs combined                               | Sunday 00:00 UTC |
| Patent File Wrapper Documents             | 1.2M calls a week                                                         | Sunday 00:00 UTC |
| Bulk Datasets downloads                   | 20 per file per year per key (XML "much higher"); 5 files per 10 s per IP | None documented  |

All keys also have a burst of 1 and a rate of 4 to 15 requests a second. Any of these returns
"HTTP 429 Too Many Requests", and ODP sends no `Retry-After` or rate-limit headers. The FAQ's "wait seven days from the time you first started using the API key" conflicts
with the rate-limits page, which is more specific, so we use the Sunday reset. The Manage API Key
page shows counters for the two weekly quotas only, none for bulk downloads.

- **Any 429 stops the run.** A download's 429 is recorded as `sent: true`, `result: "quota-429"`,
  and a 429 on any other call as a `block` record. Nothing retries, in this run or the next.
- **The block covers the key.** A send is refused with `key-blocked`, exit 2, while the latest
  `quota-429` or `block` is later than the latest `unblock` and the clock hasn't reached the first
  Sunday 00:00 UTC after it. The cause can't be told apart, and every cause but the file's yearly
  cap is key-wide or worse.
- **What the message says:** the refused file and when the block lifts. When the block came from a
  download's 429, it also says that the 429 may be that file's yearly cap (which a weekly reset
  won't lift) and prints that file's manual link. A block from a listing call has no file or link.
- **Probably capped:** a file with `quota-429` outcomes inside the count window, in two different
  reset weeks, is refused
  with `likely-capped` unless `--allow-repeat` is passed, and its manual link is printed. That
  keeps a capped file from costing a run every week.
- **`--allow-repeat` and 429s:** a `quota-429` doesn't trigger `needs-allow-repeat`. ODP refused
  the request, so no partial file exists. It still counts toward the cap of 15.
- **`ledger unblock`:** appends an `unblock` record, for a 429 the user knows was a burst, such as
  another tool using the key at the same time. It takes the lock, like any append.
- **Reset time:** computed in UTC from the local clock, so the local time zone doesn't matter.

### Lock file

- **Scope:** the lock is per host, `ledger.<host>.lock`, because a host is the only writer of its
  file. It stops two processes on one machine from appending at once. It says nothing about other
  machines, and is meant to be gitignored.
- **Taking the lock:** `open(path, "wx")` creates it exclusively. It holds
  `{pid, hostname, runId, startedAt}`. It's removed in a `finally` block and on SIGINT and SIGTERM.
- **Stale locks:** a lock is stale only when its `hostname` is this machine's and
  `process.kill(pid, 0)` throws `ESRCH`. A lock naming another hostname is always busy: that means
  the folder was copied or synced wholesale, which is the split-brain case.
- **Taking over a stale lock:** rename it to `ledger.<host>.lock.stale.<runId>`, then create the new lock
  with `wx`. A rename is atomic, so one starter wins, and the loser gets `ENOENT`, re-reads the lock,
  and sees it busy. The taker then reads the moved file. If it isn't the holder judged stale (a
  live lock replaced the stale one between the read and the rename), it restores it with `link()`
  and reports busy. A narrow race remains there, and it's accepted: the lock only covers ODP's
  one-call-at-a-time term, and the cap stays correct without it because of reserve-then-count.
- **`--on-busy`:** `stop` by default, which exits 2. `wait` polls every 5 s until `--wait-max`
  (default `30m`), then exits 2.
- **`ledger unlock`:** the manual escape hatch.
- **Signals:** SIGINT and SIGTERM abort an in-flight download, delete the partial file, append a
  `sent: true`, `result: "aborted"` outcome, release the lock, and exit 2. A second signal exits at
  once with no outcome, which leaves the reservation unresolved. It still counts, and it needs
  `--allow-repeat`.
- **Where it lives:** `lib/ledger/run.mjs`. `withRun` takes the lock and installs the handlers, and
  `attempt({ file, path, send })` does reserve, then `send({ signal })`, then `recordOutcome`. The
  sender deletes its own partial file when aborted. A second signal removes the handlers and
  re-raises itself, so the default handling ends the process. The download command uses these.
- **Readers:** `ledger status` doesn't take the lock. Appends are whole lines and only the last
  line of a file can be torn, so reading during a write is safe.

### Torn lines

Each record is appended as one `write` of the full line plus `\n`, then `fsync`, before any send.
A crash can only leave a partial _last_ line, a fragment with no newline. That reservation never
finished being written, so no send followed it, and it's safe to drop. Readers ignore the fragment
with a warning, in any host's file. The first append by a command holding the lock truncates its
own host's file back to its last newline, with a warning giving the fragment's length, so the new record never lands on the fragment
and turns it into a corrupt middle line. A fragment with no newline isn't a line, so this doesn't
break "never rewrite a line". A bad line anywhere else means the file was damaged, so the command
stops rather than guess at a count.

### Manual download link

When the ledger says no, the user's next step is the USPTO website. ODP's terms say its website
offers data products for download without an API key.

- **Template:** `https://data.uspto.gov/ui/datasets/products/files/<path>`. It's the API's file path
  (`https://api.uspto.gov/api/v1/datasets/products/files/<path>`) under the website's `ui/` route.
  It's `webUrl(path)` from `lib/urls.mjs`, the same URL `list` prints.
- **Path:** the reservation's `path`, or else the `list` catalog's path for the file name, which
  covers `PTGRAPS`, `PTGRXML`, and `APPXML`. Only other products fall back to the product page,
  `https://data.uspto.gov/bulkdata/datasets/<product>`.
- **Why it's for a person:** the website route answers with JSON holding a short-lived signed link
  (`{"Location": "<signed URL>"}`), but only to a browser. A script gets the site's HTML app or a
  challenge page, because the JSON needs an AWS WAF token. The gate is that token, not a login. So
  the link is for a person, and the tool never fetches it.
- **Where it shows:** in the `quota-cap` refusal message and in `ledger status` rows for capped
  files. These are the places a user asks "what now". There's no `ledger link`: `list` prints
  `webUrl` for any file.
- **One place to change:** both URL templates are constants in `lib/urls.mjs`, so a change on
  USPTO's side is a one-line fix.
- **The website has its own limit.** After 8 requests for one file it answers 429, "Please wait
  604800 seconds". Who that count is kept against (IP, token, or everyone) is
  unknown. The refusal message should say the link allows a few tries, not unlimited.
- **Unknown:** whether a website download counts toward the API key's 20 a year. It doesn't use
  the key, so probably not, but that isn't documented. The ledger doesn't record website downloads,
  because it can't see them.
- **Not here:** bringing the downloaded file back in, by checking its size and hash against the
  listing. That's the adopt-existing-files feature.

### CLI shape

- **Parsing:** one `ledger` entry in the `COMMANDS` table from `add-list-command`, parsed with
  `node:util` `parseArgs`. The table has neither nested commands nor positionals today, so an entry
  gains optional `subcommands` (`init | status | unlock | unblock`) and a declared positionals
  shape (`status [<product>/<file>]`), which turns on `allowPositionals`. An unknown subcommand is a usage error (exit 1).
- **Stop errors:** a new `StopError` in `lib/errors.mjs`, for "stopped for the user". The CLI prints
  it as `patent-fetch: <message>` and exits 2, as it does for `UsageError` with exit 1. A missing
  ledger, a busy lock, a corrupt line, and a refusal are all stop errors.
- **Shared flags:** `--ledger-dir`, `--source`, `--key-label`, and `--host`, as shared option objects spread
  into each command's `options`, plus `--no-ledger` where a command sends downloads. `--ledger-dir`
  is separate from any download data directory, so the ledger can live in its own repo. Boolean
  flags such as `--allow-repeat` and `--no-ledger` mean widening `Command.options`, which is
  string-only today. The lock flags `--on-busy` and `--wait-max` apply to commands that append: in this change,
  `ledger unblock`. `ledger init` creates an empty file and takes no lock.
- **Exit codes:** 0 ok, 1 usage or unexpected error, 2 stopped for the user.
- **`lib/ledger.mjs`:** exposes `openLedger`, `reserve`, `count`, `recordOutcome`, `recordBlock`,
  and `blockState`, with an injectable clock for tests. The download command in a later
  change calls `reserve`, then the check, then `recordOutcome`. On any 429 it records `quota-429`
  (or `recordBlock` for a call that isn't a download) and ends the run with exit 2.
- **`lib/dates.mjs`:** gains `yearWindowStart`, `nextResetAfter` (the first Sunday 00:00 UTC after a
  time), and `resetWeek` (which reset week a time falls in, for `likely-capped`). AGENTS.md keeps
  date math there.

### Quota cost

No upstream requests. Every ledger operation is local file I/O. This change spends no ODP quota.

### Follow-up: R2 backend (not in this change)

This is planned for after `add-file-stores`, which brings the S3 client and the R2 configuration.

- **Layout:** one create-only object per record (`If-None-Match: *`):
  `ledger/<source>/<label>/attempts/<product>/<file>/<isoTs>-<runId>.<seq>-<type>[-<sent>]`. Counting
  fields live in the key, so LIST alone gives the counts. The body holds the record.
- **Before each send:** the count is a LIST of the file's prefix in R2. It is never taken from the
  disk mirror.
- **Disk mirror:** a runner writes to R2 first, then appends to its own `attempts.<host>.jsonl`. A
  `ledger pull` (also run at the start and end of a run) does a full LIST and union-merges new
  records. The mirror serves offline `status` and is the backup if R2 is lost. In R2 mode it never
  authorizes a send.
- **R2 unreachable:** the run stops. It never falls back to the disk ledger.
- **Turning R2 on:** a one-time import of the disk ledger, which is a union and safe to repeat.
- **Lease:** a `lease.json` object written by CAS, required by default in R2 mode. It covers the
  "one call at a time per key" term. The quota cap doesn't depend on it.

  | Setting              | Default                        |
  | -------------------- | ------------------------------ |
  | `lease.enabled`      | `true`                         |
  | `lease.ttl`          | `10m`, renewed every `ttl / 3` |
  | `lease.minRemaining` | `60s`                          |
  | `lease.onBusy`       | `stop`                         |
  | `lease.waitMax`      | `30m`                          |

  Expiry is measured against R2's `Date` header. A run refuses to start if the local clock is off
  by more than `minRemaining`. If renewal fails during a signed-URL GET, the GET finishes, and the
  run stops before the next API call.

- **To check first:** that R2 supports conditional PutObject (`If-None-Match`, `If-Match`), and
  that its LIST is strongly consistent with earlier writes.

## Risks / Trade-offs

- [A disk-only ledger can't prevent a second machine from spending the same quota] → Machines may
  take turns, with a sync between (see "Taking turns across machines"), but not run at the same
  time. The R2 follow-up is the fix, and it comes before any concurrent runner.
- [The ledger is off by default, so a forgetful user runs with no cap] → Accepted, because it's
  optional by choice. A stderr line says so on every run, and a 429 still stops the run.
- [Refused reservations add lines] → They're excluded from counts and cost a few bytes each.
- [Local clock jumps forward a year] → Old attempts would age out early. Accepted on one machine.
  R2 mode measures time with the server's `Date`.
- [A host's ledger file is deleted] → With the ledger on, commands that would download stop with
  exit 2. Restore the file from git or a copy, or run `ledger init` for a fresh file (a new host name
  is safe, and the other files keep counting). Backups are up to the user until the R2 mirror
  exists, and a git repo for the ledger directory covers it.
- [USPTO changes the website's file route, or the link needs a different session] → The link is
  advice printed for a person, so a wrong one costs no quota. Both templates are in one module, and
  the product page still works as a fallback.
- [A burst 429 blocks the key until Sunday] → Accepted: ODP can't tell us the cause, and guessing
  wrong on a quota 429 risks more 429s. `ledger unblock` is the way out when the user knows.
- [ODP adds a weekly cap on bulk downloads, or moves the reset] → The block still stops the run.
  Only the printed "lifts at" time would be wrong, and the reset is one constant.
- [`fsync` on every record is slow] → About two lines per download, against downloads of seconds
  to minutes. Negligible.

## Migration Plan

1. `patent-fetch ledger init --ledger-dir <dir> --key-label <label>` asks for this machine's host
   name and creates its empty file in `<dir>/uspto/<label>/`.
2. To bring in attempts recorded elsewhere, write them as records in the format above to a file
   named `attempts.<name>.jsonl` in `<dir>/uspto/<label>/`. `ledger status` then counts them.
3. On a second machine, pull the ledger repo and run `ledger init` there. It lists the existing host
   names, asks for a different one, and adds that machine's own file.

Rollback: delete the change's code. The ledger files are plain JSONL and stay readable.

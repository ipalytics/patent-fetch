# Design

## Context

See proposal.md for why. This builds on `add-list-command`: its CLI dispatch table, exit codes,
`lib/urls.mjs`, and `node --test` setup. The only working ledger so far is the spike's `ledger.json`. It is
one JSON document, rewritten atomically after each step, and it holds one attempt for each of 31
files. ODP terms also allow only one API call at a time per key. So two runners can't share a key
safely, even if their counts are perfect.

## Goals / Non-Goals

**Goals:**

- No path can send a request without a durable record of it that any later count will see.
- One record model that works on disk now and on R2 later, with only the storage calls changing.
- A ledger that can't lose history through a bad rewrite.

**Non-Goals:**

- Fencing the ODP request itself. No storage primitive can do that, because ODP doesn't check a
  token. The lock (later the lease) covers concurrency. The order of writes and reads covers the
  count.
- Compaction or snapshots. The ledger stays small: about 4,100 files at a few lines each.

## Decisions

### Append-only records, not a rewritten document

`attempts.jsonl` is append-only. Each line is a record, and merging two copies is a union by
`(id, type)`, because a `reserve` and its `outcome` share an `id`. We considered three layouts:

| Layout                                                      | How                                                   | Why not                                                                                                         |
| ----------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| One document, CAS on every write (the spike's shape, on R2) | Lease and attempts in one object                      | Every attempt rewrites ~1 MB. One bad write can drop history                                                    |
| Lease object + ledger object, both CAS                      | Write the ledger, then confirm the lease is unchanged | Still rewrites the whole document. CAS on one object doesn't fence the other, so it needs extra ordering anyway |
| **Lock or lease + append-only records** (chosen)            | One record per event, create-only                     | None for our size                                                                                               |

### Reserve, then count

```
 append reserve{id, file, at} + fsync
   --> key blocked by a 429 ? outcome{sent:false, key-blocked}, exit 2
   --> count(file) over the count window, minus sent:false   (includes this reservation)
   --> count > 15 ? outcome{sent:false, quota-cap}, skip the file, exit 2 at the end
   --> two quota-429s for this file in different weeks, no --allow-repeat ? outcome{sent:false, likely-capped}, skip the file, exit 2 at the end
   --> earlier-line attempt not ok and no --allow-repeat ? outcome{sent:false, needs-allow-repeat}, exit 2
   --> otherwise send, then outcome{sent:true, result}   (a 429 here: result quota-429, stop the run)
```

The order puts the cap first, so a capped file always shows its manual link. `key-blocked` and
`needs-allow-repeat` stop the run at once. `quota-cap` and `likely-capped` belong to one file, so
the run goes on with the rest of the batch and exits 2 at the end if any file was refused. A
capped file shouldn't stop a 4,100-file batch. Whether to continue is the download command's call,
and the ledger only reports the refusal.

"Earlier" in the `needs-allow-repeat` check means an earlier line of the file, not an earlier
timestamp, so the new reservation never refuses itself.

Counting after the reservation, not before, keeps the cap correct even with no lock. Take two
runners reserving the same file. Each one's write finishes before its own count, so whichever
counts second sees both reservations. The worst case is that both refuse. On disk the lock already
rules this race out. The order matters for the R2 follow-up, where the cap must not depend on the
lease.

### Record format

```
{"v":1,"type":"reserve","id":"<runId>.<seq>","file":"PTGRXML/x.zip","path":"PTGRXML/2022/x.zip","at":"<ISO>","runId":"...","host":"...","pid":123}
{"v":1,"type":"outcome","id":"<runId>.<seq>","at":"<ISO>","sent":true,"result":"ok","detail":{...}}
{"v":1,"type":"block","id":"<runId>.b<seq>","at":"<ISO>","source":"listing","detail":{...}}
{"v":1,"type":"unblock","id":"<runId>.u<seq>","at":"<ISO>"}
```

- **`file` and `path`:** counts are kept by `file` (`<product>/<fileName>`), which matches the
  spike's ids and ODP's per-file quota. `path` keeps the listing's year folder, which the manual
  link needs. For catalog products the year also comes from the file name, so `path` can be rebuilt.
- **`runId`:** a compact UTC timestamp plus 4 random hex digits. It sorts by time and won't
  collide in practice.
- **`result`:** for `sent: true`, one of `ok`, `rejected` (failed file checks), `quota-429`,
  `http-error`, `html`, or `aborted`. For `sent: false`, one of `quota-cap`, `needs-allow-repeat`,
  `key-blocked`, or `likely-capped`.
- **`block` and `unblock`:** key-level records, with no `file`. `block` is for a 429 on a call that
  isn't a download, such as a listing call. A download's 429 is its `quota-429` outcome.
- **"Verified success":** a `sent: true` outcome with `result: "ok"`.
- **`detail`:** non-secret facts only, such as status codes, timings, the redirect host, sha256,
  and bytes. URLs are stored without their query string. A guard refuses to append any line that
  contains the API key's value, as the spike's logger does.
- **`v`:** lets a later format be read alongside this one.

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

ODP's API Rate Limits page (captured 2026-11-12) lists three separate limits, and one status for
all of them:

| API                                       | Limit                                                                     | Reset            |
| ----------------------------------------- | ------------------------------------------------------------------------- | ---------------- |
| Metadata, including bulk product listings | 5M calls a week, all metadata APIs combined                               | Sunday 00:00 UTC |
| Patent File Wrapper Documents             | 1.2M calls a week                                                         | Sunday 00:00 UTC |
| Bulk Datasets downloads                   | 20 per file per year per key (XML "much higher"); 5 files per 10 s per IP | None documented  |

All keys also have a burst of 1 and a rate of 4 to 15 requests a second. Any of these returns
"HTTP 429 Too Many Requests", and ODP sends no `Retry-After` or rate-limit headers (the spike saw
none). The FAQ's "wait seven days from the time you first started using the API key" conflicts
with the rate-limits page, which is more specific, so we use the Sunday reset. The Manage API Key
page shows counters for the two weekly quotas only, none for bulk downloads.

- **Any 429 stops the run.** A download's 429 is recorded as `sent: true`, `result: "quota-429"`,
  and a 429 on any other call as a `block` record. Nothing retries, in this run or the next.
- **The block covers the key.** A send is refused with `key-blocked`, exit 2, while the latest
  `quota-429` or `block` is later than the latest `unblock` and the clock hasn't reached the first
  Sunday 00:00 UTC after it. The cause can't be told apart, and every cause but the file's yearly
  cap is key-wide or worse.
- **What the message says:** when the block lifts, that a download 429 may be the file's yearly
  cap (which a weekly reset won't lift), and the file's manual link.
- **Probably capped:** a file with `quota-429` outcomes in two different reset weeks is refused
  with `likely-capped` unless `--allow-repeat` is passed, and its manual link is printed. That
  keeps a capped file from costing a run every week.
- **`--allow-repeat` and 429s:** a `quota-429` doesn't trigger `needs-allow-repeat`. ODP refused
  the request, so no partial file exists. It still counts toward the cap of 15.
- **`ledger unblock`:** appends an `unblock` record, for a 429 the user knows was a burst, such as
  another tool using the key at the same time. It takes the lock, like any append.
- **Reset time:** computed in UTC from the local clock, so the local time zone doesn't matter.

### Lock file

- **Taking the lock:** `open(path, "wx")` creates `ledger.lock` exclusively. It holds
  `{pid, host, runId, startedAt}`. It's removed in a `finally` block and on SIGINT and SIGTERM.
- **Stale locks:** a lock is stale only when it names this host and `process.kill(pid, 0)` throws
  `ESRCH`. A lock from another host is always busy, because a data dir on a shared or synced folder
  is exactly the split-brain case.
- **Taking over a stale lock:** rename it to `ledger.lock.stale.<runId>`, then create the new lock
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
- **Readers:** `ledger status` doesn't take the lock. Appends are whole lines and only the last
  line can be torn, so reading during a write is safe.

### Torn lines

Each record is appended as one `write` of the full line plus `\n`, then `fsync`, before any send.
A crash can only leave a partial _last_ line, a fragment with no newline. That reservation never
finished being written, so no send followed it, and it's safe to drop. Readers ignore the fragment
with a warning. The first append by a command holding the lock truncates the file back to its last
newline, with a warning giving the fragment's length, so the new record never lands on the fragment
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
- **Evidence:** one observation. The PTAPPCLM claims file downloaded in a logged-in browser from
  `.../ui/datasets/products/files/PTAPPCLM/2014/patent_claims_fulltext.csv.zip`. The same URL
  fetched without a browser session returned an AWS WAF challenge page. On 2026-11-14 a signed-out
  browser got JSON `{"Location": "<signed URL>"}` from such a URL, so the gate is the WAF token,
  not a login (inferred). So the link is for a person, and the tool never fetches it.
- **Where it shows:** in the `quota-cap` refusal message and in `ledger status` rows for capped
  files. These are the places a user asks "what now". There's no `ledger link`: `list` prints
  `webUrl` for any file.
- **One place to change:** both URL templates are constants in `lib/urls.mjs`, so a change on
  USPTO's side is a one-line fix.
- **The website has its own limit.** After 8 requests for one file it answers 429, "Please wait
  604800 seconds" (seen 2026-11-14). Who that count is kept against (IP, token, or everyone) is
  unknown. The refusal message should say the link allows a few tries, not unlimited.
- **Unknown:** whether a website download counts toward the API key's 20 a year. It doesn't use
  the key, so probably not, but that isn't documented. The ledger doesn't record website downloads,
  because it can't see them.
- **Not here:** bringing the downloaded file back in, by checking its size and hash against the
  listing. That's the adopt-existing-files feature.

### Spike import

Each spike attempt becomes a `reserve` record and an `outcome` record. The outcome has
`sent: true`, and `result` comes from the attempt's `result` field, or `aborted` if it has none.
Every spike attempt reached ODP or may have, so all of them count. The id is
`spike.<first 16 hex digits of sha256(file + "\n" + at)>`, so re-importing adds nothing. `path`
comes from the file's `complete.sourceUrl`, with the API prefix removed, when it's present.

### CLI shape

- **Parsing:** one `ledger` entry in the `COMMANDS` table from `add-list-command`, parsed with
  `node:util` `parseArgs`. The table has neither nested commands nor positionals today, so an entry
  gains optional `subcommands` (`init | status | import | unlock | unblock`) and a declared
  positionals shape (`import <path>`, `status [<product>/<file>]`), which turns on
  `allowPositionals`. An unknown subcommand is a usage error (exit 1).
- **Stop errors:** a new `StopError` in `lib/errors.mjs`, for "stopped for the user". The CLI prints
  it as `patent-fetch: <message>` and exits 2, as it does for `UsageError` with exit 1. A missing
  ledger, a busy lock, a corrupt line, and a refusal are all stop errors.
- **Shared flags:** `--data-dir` and `--key-label`, as shared option objects spread into each
  command's `options`. Boolean flags such as `--allow-repeat` mean widening `Command.options`, which
  is string-only today. The lock flags `--on-busy` and `--wait-max`
  apply to commands that append.
- **Exit codes:** 0 ok, 1 usage or unexpected error, 2 stopped for the user.
- **`lib/ledger.mjs`:** exposes `open`, `reserve`, `count`, `recordOutcome`, `recordBlock`,
  `blockState`, and `import`, with an injectable clock for tests. The download command in a later
  change calls `reserve`, then the check, then `recordOutcome`. On any 429 it records `quota-429`
  (or `recordBlock` for a call that isn't a download) and ends the run with exit 2.
- **`lib/dates.mjs`:** gains `yearWindowStart`, `nextResetAfter` (the first Sunday 00:00 UTC after a
  time), and `resetWeek` (which reset week a time falls in, for `likely-capped`). AGENTS.md keeps
  date math there.

### Quota cost

No upstream requests. Every ledger operation is local file I/O. This change spends no ODP quota,
and the 31 spike downloads already spent are carried in through import.

### Follow-up: R2 backend (not in this change)

This is planned for after `add-file-stores`, which brings the S3 client and the R2 configuration.

- **Layout:** one create-only object per record (`If-None-Match: *`):
  `ledger/<label>/attempts/<product>/<file>/<isoTs>-<runId>.<seq>-<type>[-<sent>]`. Counting
  fields live in the key, so LIST alone gives the counts. The body holds the record.
- **Before each send:** the count is a LIST of the file's prefix in R2. It is never taken from the
  disk mirror.
- **Disk mirror:** a runner writes to R2 first, then appends to its local `attempts.jsonl`. A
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

- [A disk-only ledger can't prevent a second machine from spending the same quota] → This change
  is for one runner. The data dir is per machine, and a lock from another host is treated as busy.
  The R2 follow-up is the fix, and it comes before any second runner.
- [Refused reservations add lines] → They're excluded from counts and cost a few bytes each.
- [Local clock jumps forward a year] → Old attempts would age out early. Accepted on one machine.
  R2 mode measures time with the server's `Date`.
- [The ledger file is deleted] → Commands that would download stop with exit 2. Restore from a
  copy, or rebuild with `ledger import` from the spike `ledger.json` and any other copies. Taking
  regular backups is up to the user until the R2 mirror exists.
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

1. `patent-fetch ledger import <spike>/ledger.json` (with `--key-label` for that key) creates the
   ledger with the 31 spike attempts.
2. `ledger status` should then show 31 files, each with a count of 1.

Rollback: delete the change's code. The ledger file is plain JSONL and stays readable.

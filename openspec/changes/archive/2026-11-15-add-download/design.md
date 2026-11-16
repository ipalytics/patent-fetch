# Design

## Context

See proposal.md for why. `list` reads a built-in catalog and makes no network calls. The ledger
(`lib/ledger.mjs`, `lib/ledger/run.mjs`) is built: `withRun` holds the lock and handles signals,
and `attempt({ file, path, send })` reserves, sends, and records an outcome. Nothing calls it yet.
This change adds the first network code and the first store.

A tested spike exists outside this repo. Its HTTP mechanics are carried over here as decisions,
stated outright.

## Goals / Non-Goals

**Goals:**

- Shape the per-file flow so `add-cloud-store` adds a second store without restructuring it.
- Make every quota-spending step conservative: check, then reserve, then send. Any surprise stops
  the run.

**Non-Goals:**

- A store plugin system, config file, or named instances.
- Streaming straight to a store with no staging.

## Decisions

### Per-file flow: probe, expected, judge

Stores report facts. One store-agnostic function decides.

```
 store.probe(F)  -> { present, size, record | null, zipOk }   disk only, for now
 expected(F)     -> the record, else the product listing      one reference for every store
 judge(...)      -> held | adoptable | missing | bad(reason)
```

```
 for each file F in range (catalog order):
   probe disk
   held with record?      --yes--> report held (and if this run has F's listing: compare -> changed?)
     | no
   need listing for F's product (fetch once per run; blocked key -> stop)
   F not in listing?      --yes--> skipped(unlisted)
   present, no record?    --> full zip test + size vs listing
                               pass -> write record (manual) -> adopted   (--check: adoptable)
                               fail -> bad
   present, record bad?   --> bad
   missing:               --check -> missing
                          free space ok? --no--> skipped(no-space)
                          ledger.attempt(send) --refused--> refused (or stop)
                          send -> .part -> checks -> rename -> record(api) -> downloaded
```

The "fill other stores" step from `add-file-stores` slots in after a file is held. With one store
it does nothing, so it isn't built here.

Alternative: each store checks itself (the earlier draft). Rejected, since every new store would
bring its own trust rule and two stores could disagree silently.

### Layout: lowercase, source first, identical to the future cloud key

`<store-dir>/<source>/<product>/<year>/<file>`, every segment lowercased. The cloud store will use
the same relative path under an optional key prefix, so disk-to-cloud is a straight copy. ODP paths
are case-sensitive, so ODP URLs are built only from the catalog and listing, never from a store path.
The record's `path` keeps the original case for the manual link.

`<source>` comes from `--source` (default `uspto`), the same flag the ledger uses.

### Records: sidecar JSON with S3-safe keys

Fields are `v`, `path`, `filesize`, `sha256`, `lastmodified`, `verifiedat`, `arrived`. They're
lowercase with no `-` or `_`, so they survive S3 user metadata unchanged: S3 lowercases keys, and
some proxies drop headers with `_`. All values are ASCII, well under the 2 KB metadata limit. In the
cloud, `filesize` becomes a decimal string. The sidecar is written to a temp name and renamed, so a
crash never leaves half a record.

`arrived: "manual"` means "found in place, not fetched by this tool". That covers browser downloads
and files copied in from elsewhere.

### Staging is its own directory

`--staging-dir` defaults to `<store-dir>/.staging`, so the final move is a same-filesystem `rename`.
If staging is elsewhere, the move is a copy, then the `.part` is deleted, and the record is written
last. Only one file is staged at a time, since downloads are serial. That's what lets a
`add-cloud-store` runner with a small disk upload from staging with no disk store.

### Free-space check before reserving

`fs.statfs` on staging (and on the store if `stat().dev` differs), against `fileSize + 256 MiB`.
It runs before `attempt()`, so a full disk is a `skipped` file with no ledger record, not a spent
download that fails with ENOSPC. 256 MiB covers the sidecar and other writers on a shared disk. It's
a constant, not a flag.

### Zip checks in JS, two depths

- **Structure (every probe):** read the end of the file, find the end of central directory record
  (and the Zip64 locator), parse the central directory, and check that every entry's local header
  offset and compressed size fit inside the file. It reads a few MB at most, and catches truncation
  and HTML.
- **Full (on landing and on adoption):** for each entry, read its local header, inflate (`stored` or
  `deflate`) with `node:zlib`, and compare `zlib.crc32` and the uncompressed size with the central
  directory. Any other compression method is `bad` with reason `zip-method`.

The full test runs once per file, and a file's record means it passed. Re-hashing the sha256 on
request is left for a later `verify` command.

Alternative: the system `unzip -t`, as in the spike. Rejected because it's a child process and an
outside binary that minimal containers (the likely cloud runner) lack. Also, Zip64 support varies
across `unzip` builds.

### ODP requests (carried over from the spike)

- **Listing:** `GET /api/v1/datasets/products/{product}?offset&limit&includeFiles=true` with
  `x-api-key`. Page by `offset` until a page is empty or adds no new `fileName`, and take the union.
  Never trust ODP's count fields. Parse `fileSize` as a safe integer, and require a `fileLastModifiedDateTime` string (the
  record's `lastmodified`), or the listing is bad (stop).
  Pages start at least 1 s apart. Retry once after 5 s on a network error or 5xx.
- **Download, first leg:** the listing's `fileDownloadURI`, which must be the API file URI for the
  catalog path (so layout, record, and URI agree),
  with `x-api-key` and `redirect: "manual"`. Expect a 302.
- **Download, second leg:** the `Location` URL, with only `user-agent`. No key, no range. Stop if
  the redirect stays on the API host. Log the URL without its query string, but keep `Expires` in the
  outcome's `detail`, since its lifetime is still unmeasured.
- **Checks:** `text/html` or a body starting with `<` → `html`. No `PK\x03\x04` signature, a size
  that doesn't match `fileSize` (or `Content-Length`, when sent), or a failed full zip test → `rejected`. The
  sha256 is computed while streaming.
- **Pacing:** download starts at least 5 s apart. Serial throughout.
- **Any download outcome other than `ok` stops the run.** A bad body may be a WAF or block page, and
  carrying on could spend quota on every later file.

### Ledger wiring

Ledger on: the whole run is inside `withRun`, and each download is one `attempt()`. Refusals map to
`refused` or a stop exactly as the ledger spec says. Listing 429s go through `recordBlock`. Before
the first listing call, `blockState` is checked. Ledger off: the run installs its own SIGINT/SIGTERM
handler that aborts the fetch and deletes the `.part`, and prints `LEDGER_OFF_NOTICE`.

`--check` doesn't take the lock. It reads the block state, and only takes the lock briefly to
append a `block` after a listing 429.

### Output

One JSON line per file on stdout, as it resolves, then a stderr summary such as
`2 downloaded, 50 held, 1 bad`. JSON Lines rather than `list`'s array, so a long or stopped run
still leaves valid output for each file it reached.

### Quota cost of each request

| Request            | Cost                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------- |
| Disk probe         | None.                                                                                        |
| Listing page       | API general quota, not a file's 20. Only for products with an unrecorded file, once per run. |
| Download first leg | One of the file's 20 a year. Reserved first, capped at 15 by the ledger.                     |
| Signed URL         | Part of the same attempt. Not counted separately.                                            |
| `--check`          | Listing pages only.                                                                          |

No path repeats a download. A failed download stops the run, and the ledger then requires
`--allow-repeat`.

### Tests

There are no live ODP calls. The lib's download entry takes an `apiBase` option, which the CLI
doesn't expose. Tests point it at two local `node:http` servers on different ports: an API that
serves listing pages and 302s, and a signed host. Different ports mean different `URL.host`
values, which exercises "no key on the signed leg". Scenarios to simulate: 302, 429 on either leg,
HTML body, short body, 5xx then 200 on a listing, and a redirect that stays on the API host. Zip
fixtures are built in the test helpers (stored, deflate, Zip64, truncated, bad CRC, unsupported
method) with a small writer, not committed binaries. Signal tests reuse the child-process pattern
from `test/fixtures/ledger-run-child.mjs`. CLI tests cover the paths that make no request: usage,
missing store dir or key, and `--check` on a fully recorded store.

### Docs

`docs/downloads.md`, short:

1. Where files go, the flags and env vars, and the sidecar.
2. What "done" means.
3. A table of what you see and what to do:
   - refused or capped: manual download from the `webUrl`, saved at the store path (link to the
     ledger docs)
   - `needs-allow-repeat`
   - 429 or blocked
   - interrupted
   - `bad`: check `ledger status <file>` before deleting, since a re-download spends quota
   - `changed`
   - `no-space`
   - `unlisted`
4. Getting to a full set: `download --check` until it exits 0.

The README gets a short `download` section linking to it, and `docs/ledger.md`'s manual link section
points to it for where to save the file.

## Risks / Trade-offs

- [ODP zips use a method other than stored or deflate, such as Deflate64 in the 4.7 GB APS file] →
  It's flagged `zip-method`, not downloaded again. Before the first live pull, run adoption against
  the files already on hand, which costs listing calls only. Add the method if one turns up.
- [`lastmodified` is mostly a migration date, and a bulk re-migration would flag many files
  `changed`] → They're flagged, not downloaded. A follow-up can add an explicit "accept listing"
  step.
- [Listing paging cost: about 450 KB per product, and the full catalog spans few products] → Once
  per run per product, and only when something is unrecorded.
- [A held file's full zip test is skipped once it has a record, so silent bit rot is caught only by
  size and structure] → The later `verify` re-hashes against the record's sha256.
- [Staging on another filesystem doubles the I/O for the final move] → It's the default only for
  staging-only cloud runners, later.

## Migration Plan

None. Files already saved by hand at the new layout are adopted on the first run.

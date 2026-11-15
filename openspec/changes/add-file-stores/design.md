# Design

## Context

See proposal.md for why. The tool downloads ODP bulk zips, serially. When the optional download
ledger is on (it's off by default), it logs every download attempt before it's sent and refuses a
file at 15 of its 20 downloads a year. Files land on local disk. No cloud store exists yet.

## Goals / Non-Goals

**Goals:**

- Never spend quota on a file that a configured store already holds and verifies.
- Keep the cloud store optional, and keep the tool fully usable with disk alone.
- Leave one narrow seam for another S3-compatible store later.

**Non-Goals:**

- A generic multi-cloud layer, or support for stores that don't speak the S3 API.
- Syncing or deleting in either direction beyond filling a store that's missing a file.

## Decisions

### R2 is the cloud store

The cost per month is small for every option we looked at, so cost doesn't decide this. R2 fits
the later plan: Workers read it through a native binding with ranged reads, and object-create
events can feed Queues and Workflows for downstream processing. B2 and S3 were the alternatives,
and either can be added later through the same S3 API.

### One narrow store interface, one S3-compatible implementation

A store does `head` (size and metadata), `get`, and `put`. The cloud implementation speaks the S3
API with an endpoint, bucket, and credentials, so B2 or S3 later means new configuration, not a new
code path. Disk is the other implementation. No plugin system and no provider abstraction beyond
this.

### Fixed read order: disk, then cloud, then ODP

What's configurable is which stores are on, not their order. The cheapest source always goes
first.

```
 need file F
   |
   v
 disk has F, verified? --yes--> done (copy to cloud if it's on and missing F)
   | no                (against its sidecar, else the listing's fileSize)
   v
 cloud has F, size matches? --yes--> pull to disk --> done
   | no
   v
 ledger allows it? --no--> stop
   | yes
   v
 log attempt --> ODP --> disk .part --> verify (size, zip) --> rename --> upload to cloud (if on)
```

Quota cost:

- **Disk check:** none.
- **Product listing call:** only for a held file with no record. It uses the API's general quota,
  not a file's 20 downloads, and isn't a download attempt in the ledger.
- **Cloud `head` and `get`:** no ODP quota. They're R2 reads, priced as Class B operations with no
  egress fee.
- **ODP download:** one of that file's 20 a year, logged and capped by the existing ledger rules.

The only new ODP requests are listing calls, which spend no download quota.

### Disk is always the staging area

Even with the cloud store on, a download lands on disk as `.part`. There it's checked against
`Content-Length` and the listing's size, and the zip is tested. Only then is it renamed and
uploaded. Streaming straight to the cloud would make verification and restart-from-zero harder.
Whether the local copy is kept after a verified upload is a retention setting.
A file that's already at its final path, such as one saved by hand, skipped staging, so it's
checked by size and zip test each time it's found.

### Done means verified in every configured store

A file on disk but missing from the cloud gets uploaded, never downloaded again.

### Expected size from the listing, recorded once

A file's own size proves nothing: a block page served as a 200 matches its own `Content-Length`.
The outside reference is the `fileSize` in ODP's product listing, which is an exact integer. The
catalog snapshot that `list` uses has no sizes, and we don't add a second snapshot to maintain.
Instead, a file is checked against the listing once, when it has no record, and its record is the
reference after that.

ODP publishes no checksum, so the sha256 is ours: computed when a file first passes the listing
check, and recorded with it.

### Records: a sidecar on disk, object metadata in the cloud

Each verified file has a record in each store that holds it: `<file>.json` next to it on disk, and
the object's metadata in R2. Both hold the listing's `fileSize`, the sha256, the listing's
`fileLastModifiedDateTime`, when it was verified, and how it arrived (`api` or `manual`).

- **Sidecar, not one manifest.** A sidecar moves and is deleted with its file, and it maps one to
  one onto object metadata. A single manifest file would be easier to read, but drifts from the
  files.
- **Not in the ledger.** The ledger holds API requests only, and it's off by default, so it can't
  say what a store holds.
- **Cloud trust.** Metadata is written only after the listing check, so a fresh machine can trust
  it. A `head` comparing the object's size with its metadata catches truncation without a read.
  Re-hashing an object is the only deeper check, and it costs a full read. Later Workers can rely
  on the sha256 without hashing again.

### Manual downloads are held files

When the ledger refuses a file (capped or likely capped), the user can download it from its
`webUrl` in a browser. Saved at its final disk path, it's an ordinary held file with no record yet:
checked against the listing, given a sidecar with `arrived: "manual"`, uploaded if the cloud store
is on, and never requested from ODP. The ledger needs no record or state change, since it holds
only API requests and the stores are checked before it. We don't think browser downloads count
against the API key's quota: they work in a private window with no sign-in, so the website can
track the IP address at most. The website has its own small per-file limit, so this is a fallback,
not a routine path. The steps are documented in docs/ alongside the ledger's manual link.

### A bad copy is flagged, never replaced

A held file or cloud object that fails its check is left alone and never triggers an ODP download,
so quota isn't spent on a guess. It isn't silent either: stderr names the file and the reason, and
the run exits 2 at the end, like a file the ledger skips.

### Credentials from the environment only

The cloud store's access keys come from environment variables, as the ODP key does. They never
appear in config, logs, or error output.

## Risks / Trade-offs

- [Two machines run downloads with separate ledgers and together spend quota twice] → Machines
  may take turns with a synced ledger, but overlapping runs need the R2 ledger follow-up. Reading
  a file from the stores first avoids most repeats.
- [An upload fails after a verified download] → The file stays on disk and the run reports it.
  The next run uploads it, with no ODP request.
- [A cloud object's metadata disagrees with the listing] → Treat it like a size or date change on a
  known file: flag it and exit 2. Don't download again to fix it.
- [A listing call hits a 429] → It stops the run and, with the ledger on, blocks the key, like any
  non-download 429. Listing calls happen only for files with no record, so they're rare after the
  first run.

## Open Questions

These must be settled before tasks are written. `specs/file-stores/spec.md` covers only the
decisions above and is marked as needing more exploration.

1. **Ledger location.** Settled by `add-download-ledger`: an optional, off-by-default ledger of
   append-only files, one per host, in a directory the user picks (which can be a git repo shared by
   machines that take turns). An R2 backend (create-only records, plus a lease) follows this change
   as its own change, and comes before any concurrent runner. It must check R2's conditional PUT and
   LIST consistency first. The ledger is built before live USPTO downloads, though a user may run
   without it. None of this blocks the store work.

2. **Cloud key layout.** Design keys for how R2 will be read, not just to mirror the source names.
   That covers:
   - Prefix listing by product and date.
   - Event-notification prefix filters, such as keeping a `raw/` area apart from later derived
     output.
   - Ranged reads into a zip's central directory.
   - Where the ledger or manifests live, if they move to R2.

   Disk and cloud names may then differ, with a fixed mapping between them.

3. **S3 request signing.** Write SigV4 ourselves on `node:crypto` (about 100 lines), or take a
   small dependency such as `aws4fetch`. The full AWS SDK is too heavy.
4. **A non-USPTO source for testing.** A local test server or a public URL, to build and exercise
   the store pipeline end to end before the ledger question is settled, without touching ODP.

   First live ODP downloads during development use XML products (`PTGRXML`, `APPXML`), which may
   fall under the rate-limits page's "much higher limit" for XML files. That's unconfirmed: every
   listed file is a `.zip`. The ledger's cap of 15 still applies, so rotate across files.

5. **Disk layout.** Where a file lives on disk: a root directory (flag and environment variable)
   and a path under it, such as `<root>/<product>/<year>/<file>`, with its sidecar beside it. The
   manual download process needs it to say where to save a file, and question 2's disk-to-cloud
   mapping starts from it.

6. **Zip test depth.** Every held file is checked each time it's found. Choose between a
   central-directory check (reads the end of the file; fast, catches truncation) and a full CRC
   pass (decompresses everything; slow on multi-GB files). A likely answer is the central directory
   every time, a full pass only when a file first lands, and a sha256 compare against the sidecar
   only on request.

## Review findings to resolve

From the 2026-11-14 code review.

- ~~Cloud verification is circular~~: resolved by "Expected size from the listing, recorded once"
  and "Records". Metadata is written only after the listing check, and the size is checked against
  the listing, not only against the metadata.
- Exit codes differ for similar stops: missing credentials exit 1, a missing ledger exits 2.
- There's no `tasks.md` yet.

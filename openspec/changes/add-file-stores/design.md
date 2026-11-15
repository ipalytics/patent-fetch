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
   | no
   v
 cloud has F, size + sha256 match? --yes--> pull to disk --> done
   | no
   v
 ledger allows it? --no--> stop
   | yes
   v
 log attempt --> ODP --> disk .part --> verify (size, zip) --> rename --> upload to cloud (if on)
```

Quota cost:

- **Disk check:** none.
- **Cloud `head` and `get`:** no ODP quota. They're R2 reads, priced as Class B operations with no
  egress fee.
- **ODP download:** one of that file's 20 a year, logged and capped by the existing ledger rules.

This change adds no new ODP requests.

### Disk is always the staging area

Even with the cloud store on, a download lands on disk as `.part`. There it's checked against
`Content-Length` and the listing's size, and the zip is tested. Only then is it renamed and
uploaded. Streaming straight to the cloud would make verification and restart-from-zero harder.
Whether the local copy is kept after a verified upload is a retention setting.

### Done means verified in every configured store

A file on disk but missing from the cloud gets uploaded, never downloaded again. Cloud objects carry
sha256, the listing's size, the product, and the date as object metadata. A `head` call can then
verify an object without reading it, and later Workers can trust it without hashing it again.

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
  known file: stop and report. Don't download again to fix it.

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

## Review findings to resolve

From the 2026-11-14 code review.

- Cloud verification is circular: a copy is checked against its own sha256 metadata, but a fresh
  machine has no expected hash, since the listing gives size only.
- Exit codes differ for similar stops: missing credentials exit 1, a missing ledger exits 2.
- There's no `tasks.md` yet.

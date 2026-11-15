# Design

> **Needs more exploration before tasks.** This change follows `add-download`. Revisit it once
> that's built, and convert the spec delta to MODIFIED where it changes `add-download`'s
> requirements (for example, the store directory becoming optional).

## Context

See proposal.md for why. `add-download` provides the disk store, staging, records, and a per-file
flow where stores only report facts (`probe`) and one function decides (`judge`) against one
expected reference (a record, else the listing). This change adds a second `probe` implementation
and the step that fills stores lacking a file.

## Goals / Non-Goals

**Goals:**

- Never spend quota on a file that any configured store holds and verifies.
- Keep the cloud store optional, and the tool fully usable with disk alone.
- Allow a runner with a small disk to keep R2 filled.

**Non-Goals:**

- A generic multi-cloud layer, or stores that don't speak the S3 API.
- A config file. It becomes worth having when a third store is real.

## Decisions

### R2 is the cloud store

Cost per month is small for every option looked at, so cost doesn't decide this. R2 fits the later
plan: Workers read it through a native binding with ranged reads, and object-create events can feed
Queues and Workflows. B2 and S3 can be added later through the same S3 API.

### Stores are an ordered list, cheapest first

What's configurable is which stores are on, not their order: disk, then cloud. The flow from
`add-download` generalizes as follows:

```
 for each store in order:  probe -> held | missing | bad
 any bad?           -> flag, exit 2 at the end, no ODP request, no fill
 source = first held store, else ODP (ledger-gated) -> staging
 fill each missing store from source (through staging)
 done = every store held
```

With disk alone, this is exactly `add-download`'s flow.

### Same path on disk and in the cloud

Key = `[<prefix>/]<source>/<product>/<year>/<file>`, all lowercase, the disk store's relative path
unchanged. A prefix such as `raw/` keeps the downloaded files apart from later derived output for
event-notification filters. Listing by product and year is a prefix listing.

### Records as object metadata

The sidecar's fields (`v`, `path`, `filesize`, `sha256`, `lastmodified`, `verifiedat`, `arrived`)
go into `x-amz-meta-*` unchanged, since they're already lowercase ASCII with no `_`. `filesize` is a
decimal string there. Metadata is written in the same `put` as the body, and only after the
file passed `add-download`'s checks, so a fresh machine can trust it.

### Cloud verification by `head`

A cloud copy is held when the object's size equals its metadata's `filesize`, which equals the
expected size (a disk record's, else the listing's). No body read. Re-hashing an object costs a
full read, so it's left to the later `verify`.

### Disk store optional; staging-only runs

With a cloud store on and no `--store-dir`, the run needs `--staging-dir`. A fetched or pulled file
is staged, checked, uploaded, `head`-verified, and then deleted. Free space needed is one file plus
the margin. Downloads are serial, so staging never holds two.

### Credentials from the environment only

Access keys come from environment variables, as the ODP key does. They never appear in flags,
config, logs, or error output.

### Quota and cost

| Request      | Cost                                                              |
| ------------ | ----------------------------------------------------------------- |
| R2 `head`    | Class B operation per file per run. No ODP quota.                 |
| R2 `put`     | Class A operation, once per file. No ODP quota.                   |
| R2 `get`     | Class B plus no egress fee, only to fill disk. No ODP quota.      |
| ODP download | Unchanged from `add-download`: only when no store holds the file. |

## Risks / Trade-offs

- [Two machines run downloads with separate ledgers and together spend quota twice] → Reading every
  store first avoids most repeats. Overlapping runs need the R2 ledger follow-up.
- [An upload fails after a verified download] → The file stays in staging or on disk, and the run
  reports it not done. The next run uploads it with no ODP request. In a staging-only run, the
  staged file is kept until its upload succeeds.
- [Disk and cloud records disagree] → Both flagged `bad`, nothing filled or downloaded.

## Open Questions

1. **S3 request signing:** write SigV4 on `node:crypto` (about 100 lines), or take a small
   dependency such as `aws4fetch`. The full AWS SDK is too heavy.
2. **Flag and environment variable names** for the endpoint, bucket, prefix, and credentials.
3. **Uploads of multi-GB files:** single `put` limits versus multipart upload, and how multipart
   carries metadata.
4. **Exit codes:** missing credentials exit 1 (a usage error), consistent with a missing
   `USPTO_API_KEY` in `add-download`. Confirm.
5. **R2 conditional writes** (`If-None-Match: *`), so two runners never overwrite each other's
   object.

# Design

## Context

See proposal.md for why. `add-store-seam` puts every store behind one contract (`probe`, `get`,
`put`, optional `local`, `adopt`, and `prepare`) with disk as the only implementation, and picks
stores by location scheme. This change adds a second implementation for `s3:` and the step that
fills stores lacking a file. The S3 store has `probe`, `get`, and `put` only: no local path, no
adoption, and no local space to `prepare`.

The first full pull is done: 4,059 files, 304 GB, all on one disk. The largest is 404 MB.

## Goals / Non-Goals

**Goals:**

- Never spend quota on a file that any store in the run holds and verifies.
- Keep the S3 store optional, and the tool fully usable with disk alone.
- Allow a runner with a small disk to keep R2 filled.
- Switching from R2 to another S3-compatible vendor is configuration only.

**Non-Goals:**

- Stores that don't speak S3. The contract allows them later, each as a new module.
- A config file.
- Multipart upload. The largest file is 404 MB, far under R2's single-`put` limit of about 5 GB.

## Decisions

### One S3 store, R2 by configuration

The store targets the S3 API, not R2. R2 is the planned vendor: Workers read it through a native
binding with ranged reads, object-create events can feed Queues and Workflows, and there's no egress
fee. Only `PATENT_FETCH_S3_ENDPOINT` and `PATENT_FETCH_S3_REGION` differ by vendor:

| Vendor | Endpoint                                        | Region     |
| ------ | ----------------------------------------------- | ---------- |
| R2     | `https://<account-id>.r2.cloudflarestorage.com` | `auto`     |
| AWS S3 | `https://s3.<region>.amazonaws.com`             | `<region>` |
| B2     | `https://s3.<region>.backblazeb2.com`           | `<region>` |

Path-style addressing (`<endpoint>/<bucket>/<key>`), which all three accept.

### Stores are an ordered list, one per kind

Flag order is read order. Since the core can't know which store is cheapest, putting disk first is
the user's job, and the docs say so. One store per kind keeps credentials one set per run and
`<store-dir>` meaningful for staging. Two buckets in one run would need named instances, which is
out of scope.

The per-file flow from `add-download` generalizes as follows:

```
 for each store, in order:   probe -> judge -> held | adoptable | missing | bad
 any bad?           -> flag, no ODP request, no fill, exit 2 at the end
 adoptable?         -> adopt on disk (now held there)
 all held?          -> held
 source = first held store with `local`, else first held store,
          else a checked copy in staging, else ODP (ledger-gated)
   ODP or a store with no `local` -> staging, checked (download checks, or pulled-file checks),
                                     then kept as a checked copy
 staging free space, then `prepare` on each missing store that has it
 put to each missing store, those with `local` first, from the source's local path or staging
 delete the checked copy once any store holds the file
 done = every store held; `copied` when nothing came from ODP
```

With disk alone, this is exactly `add-download`'s flow. Preferring a source with `local` means a
disk-to-S3 fill uploads straight from the store, with no staging copy. Putting to stores with
`local` first means a paid download is on disk before any upload starts.

A file adopted on disk counts as held there, so the same run fills S3 from it. That's the whole
manual-save route for a machine with no disk store: add a scratch disk store for one date.

A file filled from another store, with no ODP request, reports the new state `copied`, which counts
as done. A backfill run then reads as `4059 copied`, not as `held`.

### Store lists

`--store` repeats, and its order is the run's order. `--store-dir <path>` stays shorthand for one
disk store and can't be combined with `--store`, so order is never ambiguous. With no flag,
`PATENT_FETCH_STORES` is split on commas and each entry trimmed. An empty entry exits 1 with an
error starting `--store:`. With neither, `PATENT_FETCH_STORE_DIR` names one disk store, as today.
Every store is opened (`create`, no I/O) before any request, so a bad location or missing
credentials stop the run first, `--check` included.

### S3 locations

`s3://<bucket>[/<prefix>]`. The bucket must follow S3 naming (3 to 63 characters: lowercase letters,
digits, `.`, `-`). A trailing `/` on the prefix is dropped. A location with userinfo, a query, or a
fragment is rejected with an error starting `--store:` that doesn't echo the userinfo, since it
could hold a key. The store's printable `location` is `s3://<bucket>[/<prefix>]`, never the
endpoint's credentials.

### Checked copies in staging

A staging-only run whose upload fails would otherwise lose a paid download, since the next run's
probes see every store missing. So once a fetched or pulled file passes its checks, the core
renames its `.part` to `<staging-dir>/<file>` and writes the record beside it as `<file>.json`.
File names are unique across products, as `.part` names already assume. The copy is deleted as soon as any store in the run holds the file,
so with a disk store first it lasts only until the disk `put`.

Before asking ODP for a file no store holds, the core looks for a checked copy. One whose size and
sha256 match its record, whose record names the file's listing path, and whose `lastmodified`
matches the listing, is the source, with no ODP download. The listing call is still made, since no
store has a record for the file. Hashing it is a full local read and costs
no quota. One that fails is deleted with a warning, and the file is treated as missing. `--check`
doesn't look at staging.

### Same path on disk and in S3

Key = `[<prefix>/]<source>/<product>/<year>/<file>`, all lowercase, the disk store's relative path
unchanged. A prefix such as `raw/` keeps the downloaded files apart from later derived output for
event-notification filters. Listing by product and year is a prefix listing.

### Records as object metadata

The sidecar's fields go into `x-amz-meta-*` unchanged, since they're already lowercase ASCII with no
`_` (the record typedef in `lib/store/record.mjs` keeps them so). `filesize` and `v` are decimal
strings there, parsed back and checked with `recordProblem`. Metadata is written in the same `put`
as the body, only after the file passed its checks, so a fresh machine can trust it. The record is
well under R2's 8,192-byte metadata limit.

### Probe by `head`; check pulls fully

`probe` sends one `head`: present, size, and the record from metadata, with `structure: null`. So
`judge` treats it as a held file with a record, comparing sizes and, with a listing, `changed`. An
object with no metadata has no record and no record error. The S3 store reports that as a record
error (`no record in object metadata`), so `judge` returns `bad` with reason `record` and never asks
for a listing or an adoption that S3 can't do.

Re-hashing an object costs a full read, so `head` is the only routine check. A pull to disk is
already a full read, so it gets the full checks (size, sha256 against the record, zip test) in
staging before the disk store's `put`.

A pull that fails its checks would otherwise repeat every run, paying for the read each time. With
the ledger on, the run appends a `bad` record with the store's location, the path, and the object's
ETag, and later runs on any host flag that object without a `get` while its ETag is unchanged.
Replacing the object changes its ETag, which clears the flag with no command. The ledger is the only
state shared across hosts today, so it holds this too. With the ledger off, the pull repeats, and
the warning says so.

### A missing bucket stops the run

A `head` answers 404 for a missing key and a missing bucket alike, so a mistyped bucket would make
every file look missing and spend an ODP download before the upload failed. The first probe of a run
lists at most one key in the bucket (`GET /<bucket>?list-type=2&max-keys=1`), and a 404 stops the
run. A wrong prefix in a real bucket can't be told apart this way. The credentials therefore need
permission to list the bucket, and a 403 there says so. On AWS they'd need it anyway, since a `head`
for a missing key without it gets a 403, not a 404.

### No overwrite: `If-None-Match: *`

Every `put` sends `If-None-Match: *`. R2 and S3 answer 412 when the key exists, which the store
throws as `EEXIST`, as disk's `put` does. After the upload, `put` sends a `head` and returns only
when the object's size and metadata match what it sent, so the core trusts a returned `put` from any
store. The core already stops on `EEXIST`, so a race between two
runners stops one of them, exit 2, and the next run probes what the other wrote.

### SigV4 on `node:crypto`

Header-signed requests for `HEAD`, `GET`, and `PUT`, with an unsigned payload
(`x-amz-content-sha256: UNSIGNED-PAYLOAD`) so a 404 MB body isn't hashed twice. That's about 100
lines in `lib/store/sigv4.mjs`, tested against AWS's published SigV4 test vectors. The alternative,
`aws4fetch`, is small and has no deps, but AGENTS.md prefers ~100 lines of our own code, and the
signer is a stable spec. The full AWS SDK is too heavy.

The body is streamed from the file with a `Content-Length` and `x-amz-checksum-sha256` set to the
record's hash, so the server refuses bytes that don't match the record. `put` also hashes what it
sends and, on a mismatch, ends the request and throws `SourceMismatchError`, so the core flags the
source copy `bad` rather than reading the server's refusal as a failed upload. With an unsigned payload, integrity
comes from the `head` after the upload: its size and metadata must match before the file counts as
held. Uploads and pulls are watched for stalls with `--stall-timeout`, as downloads are, and report
bytes through the same progress events.

### Disk store optional; staging-only runs

Staging is `--staging-dir`, else `PATENT_FETCH_STAGING_DIR`, else the disk store's `.staging`. With
no disk store, a download run needs one of the first two; `--check` stages nothing and needs none.
A fetched file is staged, checked, kept as a checked copy, uploaded, `head`-verified, and then
deleted. Free space needed is one file plus the margin. Downloads are serial, so staging holds at
most one file beyond checked copies left by failed uploads.

### Configuration from the environment

| Variable                            | Meaning                                                 |
| ----------------------------------- | ------------------------------------------------------- |
| `PATENT_FETCH_STORES`               | Comma-separated store locations, used with no `--store` |
| `PATENT_FETCH_STAGING_DIR`          | Staging, used with no `--staging-dir`                   |
| `PATENT_FETCH_S3_ENDPOINT`          | S3 endpoint URL                                         |
| `PATENT_FETCH_S3_REGION`            | Signing region (default `auto`)                         |
| `PATENT_FETCH_S3_ACCESS_KEY_ID`     | Access key id (secret)                                  |
| `PATENT_FETCH_S3_SECRET_ACCESS_KEY` | Secret access key (secret)                              |

The names are namespaced, not the standard `AWS_*`, so other AWS tools in the same shell (such as
S3 Vectors work) never pick up the R2 keys, or the reverse. `.env.example` lists them all, and
Ryan's out-of-repo `.env.op` holds 1Password references for `op run --env-file`. Missing
credentials exit 1 with an error naming the variable, as a missing `USPTO_API_KEY` does.

### Backfill through the tool

The first fill uploads the 304 GB already on disk with
`download --store <disk> --store s3://<bucket>/raw` over the full range. Every file is held on disk
with a record, so the run makes no listing call and no ODP download: one `head` and one `put` per
file. A download run still needs `USPTO_API_KEY` set, as it does today. A copy outside the tool is
rejected, because its objects would have no metadata and so be `bad`.

### Quota and cost

| Request      | Cost                                                                         |
| ------------ | ---------------------------------------------------------------------------- |
| S3 `head`    | R2 Class B, once per file per run, plus once after each `put`. No ODP quota. |
| S3 `put`     | R2 Class A, once per file. No ODP quota.                                     |
| S3 `get`     | R2 Class B, with no egress fee. Only to fill disk. No ODP quota.             |
| ODP download | Unchanged from `add-download`: only when no store holds the file.            |

## Risks / Trade-offs

- [Two machines run downloads with separate ledgers and together spend quota twice] → Reading every
  store first avoids most repeats, and `If-None-Match` stops the second upload. Overlapping runs
  still need the R2 ledger follow-up.
- [An upload fails after a verified download] → The file stays on disk or as a checked copy in
  staging, and the run reports it not done. The next run uploads it with no ODP download.
- [A checked copy is left in a staging directory the next run doesn't use] → That run downloads
  the file again. The docs say to keep `--staging-dir` the same across staging-only runs.
- [Disk and S3 records disagree] → The `changed` check against a listing catches a size or date
  difference. A sha256-only difference shows up only on a pull, where the hash is checked.
- [A pull to a disk store that's first in the order turns a one-date manual run into a bulk pull] →
  The manual-save message gives a one-date range.
- [Unsigned payload] → TLS covers transport, and the post-upload `head` checks size. A body that's
  corrupted but the right size would be caught by the later `verify`, or by any pull.

## Open Questions

None. R2's `If-None-Match: *` on `PutObject` was confirmed on 2026-11-19 against
`ipa-patents-bulk`, signed with `curl --aws-sigv4`: the first put returned 200, a second put to the
same key returned 412, and the delete returned 204.

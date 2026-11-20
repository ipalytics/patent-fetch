# Design

## Context

See proposal.md for why. `lib/store/s3.mjs` sends every request through one `send` helper:
`checkBucket`, `head` (probes and the check after an upload), `get`, and `put`. A non-2xx answer
becomes a `StopError` in `refused`, a stall a `StallError` from `watched`, and a dropped connection
a `TypeError` (`fetch failed`) from `fetch`. Any of these stops the run today. None of them spends
ODP quota.

## Goals / Non-Goals

**Goals:**

- Ride out a brief R2 or network blip with no stop and no outside wrapper.
- Never turn a real refusal (auth, missing bucket, an existing object) into a retry loop.
- Keep the retry inside the S3 store, so the core's per-file flow doesn't change.

**Non-Goals:**

- Retrying ODP. Download requests spend quota and keep their rules.
- Making attempts or waits configurable.
- Resuming a transfer partway.

## Decisions

### What's retried

| Failure                                    | Retried | Why                                                     |
| ------------------------------------------ | ------- | ------------------------------------------------------- |
| HTTP 5xx                                   | yes     | Server-side and usually brief, as on 2026-11-20         |
| HTTP 429                                   | yes     | S3 or R2 throttling; unrelated to ODP's 429             |
| Network error (`fetch` rejects, not abort) | yes     | A dropped connection, as on 2026-11-20                  |
| Stall (`--stall-timeout`)                  | yes     | A network failure by another name, and no quota at risk |
| Any other 4xx, including 403 and 404       | no      | Auth or config; a retry gives the same answer           |
| 412 on upload                              | no      | `EEXIST`, except for a retried upload (below)           |
| Abort (Ctrl-C twice, SIGTERM)              | no      | The user asked to stop                                  |
| Source doesn't match its record            | no      | The file is bad; a retry reads the same bytes           |

`refused` attaches the HTTP status to its `StopError`, so the retry can tell 5xx and 429 from the
rest without parsing messages.

### Three attempts, 5 s then 30 s

R2's 500s and dropped connections cleared well inside the outside wrapper's 5 minutes. Two retries
cover a blip and a short outage, and add at most 35 s before a real outage stops the run. Fixed
waits, no jitter: one serial run per machine doesn't stampede.

### One wrapper around `send`

`withRetry({ what, key, fn })` in `s3.mjs` runs `fn` up to three times. Before each retry it sends a
`store-retry` progress event and sleeps through the injected `sleep`, which aborts with the run's
signal. Every request goes through it, including the bucket check and the `head` after an upload.

A retried `get` deletes the partial file it created, then opens `to` again, so the contract's "`to`
must not exist" still holds. A retried `put` reopens the source and sends the whole body again, and
the server's `x-amz-checksum-sha256` check still applies.

### A retried upload that finds its own object

If an upload reached the bucket but its response was lost, the retry gets 412. On a retried attempt
only, the store then runs the `head` it already runs after every upload. Size and every metadata
field matching what it sent means the earlier attempt landed, and `put` returns. Any difference is
another runner's object, and `put` throws `EEXIST` as before. The record's `verifiedat` makes a
match by another runner practically impossible. A 412 on the first attempt is always `EEXIST`.

### Reporting through the run's progress

Stores have no output channel today. `StoreOptions` gains optional `progress` and `sleep`, passed
from `download` through `openStores` and `openStore`. Disk ignores both. The event is
`{ type: "store-retry", location, file, failure, waitMs }`, printed like `listing-retry`:
`<file>: <location>: HTTP 500; retrying in 5s`. `file` is the key's last segment, and `location`
is the printable `s3://` location, so no credential can reach it.

### Quota and cost

| Request  | Cost                                                          |
| -------- | ------------------------------------------------------------- |
| S3 retry | One more R2 Class A (`put`) or Class B (`head`, `get`, list). |
| ODP      | None. Unchanged.                                              |

## Risks / Trade-offs

- [A long outage now takes 35 s longer to stop the run] → Small next to a 400 MB upload, and the
  stop message is unchanged.
- [A stall retried twice can hold a run for 3 × `--stall-timeout`] → Each attempt still has to move
  no data for the whole timeout first. The user's timeout bounds it.
- [A retried upload re-reads a file from disk] → The checksum header still guards the bytes, and the
  extra read is local.

## Open Questions

None.

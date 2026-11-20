# Spec Delta

## MODIFIED Requirements

### Requirement: Append-only attempt records

Each `attempts.<host>.jsonl` SHALL hold one JSON record per line, each with an `id` that is
unique for its type. A `reserve` record starts an attempt for a file. An `outcome` record with the
same `id` says whether a request was sent and how it ended. `block` and `unblock` records apply to
the whole key, not a file. A `bad` record names a remote store's copy that failed its checks. A host
SHALL append only to its own file, and existing lines SHALL NOT be rewritten or removed.

#### Scenario: An attempt that is sent

- **WHEN** an attempt is reserved and its request is sent and completes
- **THEN** this host's file gains one `reserve` line and one `outcome` line with `sent: true`, and
  no earlier line changes

#### Scenario: Other hosts' files untouched

- **WHEN** this host appends a record
- **THEN** every other host's file is unchanged

## ADDED Requirements

### Requirement: Bad remote copies

When a copy pulled from a remote store fails its checks, a download run with the ledger on SHALL
append a `bad` record holding the store's `location`, the file's store `path`, the object's `etag`,
the `reason`, and a `detail` line. Download runs, `--check` included, SHALL read every host's `bad`
records, and treat a copy at the same location and path with the same ETag as `bad` for the latest
record's reason. A copy with another ETag SHALL NOT be affected.

#### Scenario: Recorded once

- **WHEN** a run pulls `uspto/ptgrxml/2024/ipg240102.zip` from `s3://patents/raw` and its sha256
  doesn't match its record
- **THEN** this host's file gains one `bad` line with `location` `s3://patents/raw`, that `path`,
  the object's `etag`, and `reason` `sha256`

#### Scenario: Read by another host

- **WHEN** host `a` recorded a `bad` copy and host `b` runs `download --check` over that file while
  the object's ETag is unchanged
- **THEN** host `b` reports it `bad` with the recorded reason and makes no `get`

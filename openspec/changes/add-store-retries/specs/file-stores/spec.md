# Spec Delta

## ADDED Requirements

### Requirement: Retrying S3 requests

An S3 request that fails with HTTP 5xx, HTTP 429, a network error, or a stall SHALL be retried, up
to 3 attempts in all, waiting 5 s before the second and 30 s before the third. A transfer SHALL
start again from zero. Any other HTTP status, an abort, and a source file that doesn't match its
record SHALL NOT be retried. A request that fails on its last attempt SHALL stop the run, exit 2,
as before.

#### Scenario: One HTTP 500 on a probe

- **WHEN** the S3 store answers HTTP 500 to a file's `HEAD`, then 200
- **THEN** the file is judged from the second answer and the run goes on

#### Scenario: Upload connection drops

- **WHEN** an upload's connection drops partway and the next attempt succeeds
- **THEN** the file is uploaded in full, reported done, and no ODP request is made

#### Scenario: Three failures

- **WHEN** the S3 store answers HTTP 503 to all three attempts at a request
- **THEN** the run stops with exit 2, stderr names the store and the status, and no ODP download is
  made for the file

#### Scenario: Not retried

- **WHEN** the S3 store answers HTTP 403
- **THEN** the run stops at once with exit 2, with no retry

### Requirement: Retried upload finds its own object

When a retried upload is refused because the key exists, the store SHALL compare the object with
what it sent. An object whose size and record match SHALL count as uploaded. Any other object SHALL
be treated as another runner's, as in "No overwrite in S3".

#### Scenario: Response lost after the object was stored

- **WHEN** an upload is stored but its response is lost, and the retry is refused with HTTP 412
- **THEN** the object matches what was sent, the file counts as uploaded, and the run goes on

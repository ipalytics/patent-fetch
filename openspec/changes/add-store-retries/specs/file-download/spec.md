# Spec Delta

## MODIFIED Requirements

### Requirement: Progress during waits

A run SHALL say on stderr when it waits on something other than its own pacing: a listing page
retry, with the failure and the wait; an S3 request retry, with the store, the file, the failure,
and the wait; and a busy ledger lock with `--on-busy wait`, once, with who holds it and the longest
wait.

#### Scenario: Listing retry

- **WHEN** a listing page gets HTTP 503
- **THEN** stderr has `patent-fetch: PTGRXML listing: HTTP 503; retrying in 5s` before the retry

#### Scenario: S3 retry

- **WHEN** an upload of `ipg240102.zip` to `s3://patents/raw` gets HTTP 500
- **THEN** stderr has
  `patent-fetch: ipg240102.zip: s3://patents/raw: HTTP 500; retrying in 5s` before the retry

#### Scenario: Busy lock

- **WHEN** another run holds the ledger lock and the run has `--on-busy wait --wait-max 30m`
- **THEN** stderr has one line naming the holder and `30m` before the first wait, and no more while
  it keeps waiting

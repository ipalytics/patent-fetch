# Spec Delta

## MODIFIED Requirements

### Requirement: Store directory

A run's stores SHALL be each `--store <location>` in order, with `--store-dir <path>` as shorthand
for `--store <path>`; with no store flag, the comma-separated `PATENT_FETCH_STORES`; else
`PATENT_FETCH_STORE_DIR`. A run SHALL take at most one store of each kind, else exit 1 with an error
starting `--store:`. An empty `--store` or `--store-dir` SHALL exit 1 with an error starting with
that flag, and an empty `PATENT_FETCH_STORE_DIR` counts as unset. A `download` run with no store
SHALL exit 1 with an error that starts `--store:`, before any request.

#### Scenario: No store directory

- **WHEN** the user runs `patent-fetch download --year 2024` with no `--store`, no `--store-dir`,
  no `PATENT_FETCH_STORES`, and no `PATENT_FETCH_STORE_DIR`
- **THEN** stderr has an error starting `--store:`, no request is made, and the exit code is 1

#### Scenario: Flag wins

- **WHEN** `PATENT_FETCH_STORE_DIR` is `./a` and the run passes `--store-dir ./b`
- **THEN** files are kept under `./b`

#### Scenario: Store flag

- **WHEN** the run passes `--store ./b`
- **THEN** files are kept under `./b`, as with `--store-dir ./b`

#### Scenario: Both flags

- **WHEN** the run passes `--store ./a --store-dir ./b`
- **THEN** stderr has an error starting `--store:`, no request is made, and the exit code is 1

#### Scenario: Empty store flag

- **WHEN** `PATENT_FETCH_STORE_DIR` is `./a` and the run passes `--store ""`
- **THEN** stderr has an error starting `--store:`, no request is made, nothing is kept under `./a`,
  and the exit code is 1

#### Scenario: Flags replace the environment list

- **WHEN** `PATENT_FETCH_STORES` is `./a,s3://bucket/raw` and the run passes `--store ./b`
- **THEN** the run's only store is the disk store at `./b`

#### Scenario: Two stores of one kind

- **WHEN** the run passes `--store ./a --store ./b`
- **THEN** stderr has an error starting `--store:`, no request is made, and the exit code is 1

## ADDED Requirements

### Requirement: S3 store

`--store s3://<bucket>[/<prefix>]` SHALL name an S3-compatible store, such as Cloudflare R2, at the
endpoint in `PATENT_FETCH_S3_ENDPOINT`, signing for `PATENT_FETCH_S3_REGION` (default `auto`). With
no S3 store in the run, the tool SHALL make no cloud requests.

#### Scenario: Default is disk only

- **WHEN** the user downloads a file with only a disk store
- **THEN** the file is kept on disk and no cloud request is made

#### Scenario: Disk and S3

- **WHEN** the user downloads a file with `--store ./s --store s3://patents/raw`
- **THEN** the file is kept on disk and in the bucket `patents`

### Requirement: S3 key

An S3 object's key SHALL be the file's disk store path, under the location's prefix when it has
one.

#### Scenario: Key with a prefix

- **WHEN** `PTGRXML/2024/ipg240102.zip` is uploaded to `s3://patents/raw`
- **THEN** its key is `raw/uspto/ptgrxml/2024/ipg240102.zip` in the bucket `patents`

### Requirement: S3 credentials

The S3 store's access keys SHALL come from `PATENT_FETCH_S3_ACCESS_KEY_ID` and
`PATENT_FETCH_S3_SECRET_ACCESS_KEY` only, and SHALL never appear in flags, logs, or error output.
With an S3 store in the run and any of these or `PATENT_FETCH_S3_ENDPOINT` unset, the run SHALL stop
before any request, exit 1.

#### Scenario: Missing credentials

- **WHEN** the run has an S3 store and `PATENT_FETCH_S3_SECRET_ACCESS_KEY` isn't set
- **THEN** no request is made, stderr names `PATENT_FETCH_S3_SECRET_ACCESS_KEY`, and the exit code
  is 1

### Requirement: Read order across stores

Before any ODP request for a file, the tool SHALL look for it in each of the run's stores, in order.
ODP SHALL be asked only when no store holds the file.

#### Scenario: In the S3 store only

- **WHEN** the disk store lacks the file and the S3 store holds a verified copy
- **THEN** the file is pulled from S3 to disk and no ODP request is made

### Requirement: Fill missing stores

A copy held in one store SHALL be copied to each of the run's stores that lacks it, with no ODP
request. `--check` SHALL copy nothing, and SHALL report a file held in some stores but not all as
`missing`.

#### Scenario: Disk has it, S3 doesn't

- **WHEN** the disk store holds a verified copy and the S3 store lacks the file
- **THEN** the file is uploaded from disk and no ODP request is made

### Requirement: Bad in any store

When any store's copy of a file is bad, the run SHALL flag it, make no ODP request for it, copy it
to no other store, go on to other files, and exit 2 at the end.

#### Scenario: Bad on disk, missing in S3

- **WHEN** the disk store's copy is truncated and the S3 store lacks the file
- **THEN** it's reported `bad`, nothing is uploaded or downloaded, and the run exits 2 at the end

### Requirement: Pulled files are checked

A file copied from the S3 store SHALL land in staging and pass the size check, a sha256 match with
its object record, and the full zip test before any other store gets it. A pulled file that fails
SHALL be deleted from staging, and the object SHALL be reported `bad` and left in place.

#### Scenario: Corrupt object

- **WHEN** an object's bytes don't match its record's `sha256`
- **THEN** nothing is written to disk, the object stays, it's reported `bad`, and no ODP request is
  made

### Requirement: S3 records

An S3 object SHALL carry the disk record's fields as object metadata, written in the same upload as
its body, and only for a file that passed the download checks or held-file verification. A file
pulled to disk SHALL get a record with the object's fields and a new `verifiedat`.

#### Scenario: Metadata matches the sidecar

- **WHEN** a held file with a sidecar is uploaded
- **THEN** the object's metadata holds the sidecar's `v`, `path`, `filesize`, `sha256`,
  `lastmodified`, `verifiedat`, and `arrived`

### Requirement: S3 verification

An S3 copy SHALL count as held only when its object size equals its record's `filesize`, checked
without reading the body. With the product's listing, the record's `filesize` and `lastmodified`
SHALL also match it, or the copy is `bad` with reason `changed`. An object with a bad record is
`bad`.

#### Scenario: Size mismatch

- **WHEN** the S3 store holds an object whose size disagrees with its record
- **THEN** no ODP request is made for it, it's reported `bad`, and the run exits 2 at the end

### Requirement: S3 object without a record

An object at a file's key with no record in its metadata SHALL be reported `bad` with reason
`record`. The S3 store SHALL NOT adopt it, and the run SHALL NOT replace it.

#### Scenario: Object uploaded by hand

- **WHEN** someone uploaded `ipg240102.zip` to its key with no metadata
- **THEN** it's reported `bad` with reason `record`, and nothing is uploaded or downloaded for it

### Requirement: No overwrite in S3

An upload SHALL NOT replace an existing object. If an object appears at the key between the probe
and the upload, the run SHALL leave it, keep the file where it was, and stop, exit 2. The next run
probes that object.

#### Scenario: Another runner uploaded first

- **WHEN** another machine uploads `ipg240102.zip` while this run is downloading it
- **THEN** this run's upload is refused, the file stays in staging or on disk, and the run stops
  with exit 2

### Requirement: Done in every store

A file SHALL count as done only when it's held in every store of the run. A failed upload SHALL
leave the file where it is and report it not done, and the next run SHALL upload it with no ODP
request.

#### Scenario: Upload fails

- **WHEN** a file is downloaded and verified but its upload fails
- **THEN** the run reports it not done and the file stays on disk or in staging

### Requirement: Staging-only runs

A run with no disk store SHALL need `--staging-dir` or `PATENT_FETCH_STAGING_DIR`, else exit 1 with
an error starting `--staging-dir:`. It SHALL keep at most one file in staging, upload it, verify the
upload, and then delete the staged copy. A failed upload SHALL keep the staged copy.

#### Scenario: Small-disk runner

- **WHEN** a run with only an S3 store downloads two files
- **THEN** each is uploaded and verified, and staging is empty at the end

#### Scenario: No staging directory

- **WHEN** the run's only store is `s3://patents/raw` and no staging directory is set
- **THEN** stderr has an error starting `--staging-dir:`, no request is made, and the exit code is 1

### Requirement: Manual saves with no disk store

When a file is capped and the run has no disk store, the message SHALL say to save the file into a
disk store and rerun that file's date with that store before the S3 store. That run SHALL adopt the
file on disk and upload it, with no ODP request.

#### Scenario: New machine, one capped file

- **WHEN** the user saves `ipg240102.zip` at `./tmp-s/uspto/ptgrxml/2024/ipg240102.zip` and runs
  `download --from 2024-01-02 --to 2024-01-02 --store ./tmp-s --store s3://patents/raw`
- **THEN** the file is reported `adopted`, it's uploaded with `arrived: "manual"`, and no ODP
  download is made

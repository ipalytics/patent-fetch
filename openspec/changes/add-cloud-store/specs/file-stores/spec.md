# Spec Delta

## ADDED Requirements

### Requirement: Cloud store

A cloud store (Cloudflare R2, through its S3-compatible API) SHALL be optional and off by default.
With it off, the tool SHALL make no cloud requests.

#### Scenario: Default is disk only

- **WHEN** the user downloads a file without turning the cloud store on
- **THEN** the file is kept on disk and no cloud request is made

#### Scenario: Cloud store on

- **WHEN** the user downloads a file with the cloud store on
- **THEN** the file is kept on disk and in the cloud store

### Requirement: Cloud key

A cloud object's key SHALL be the file's disk store path relative to the store directory, under an
optional prefix.

#### Scenario: Key with a prefix

- **WHEN** `PTGRXML/2024/ipg240102.zip` is uploaded with prefix `raw`
- **THEN** its key is `raw/uspto/ptgrxml/2024/ipg240102.zip`

### Requirement: Read order across stores

Before any ODP request for a file, the tool SHALL look for a held copy on disk, then in the cloud
store. ODP SHALL be asked only when no configured store holds the file.

#### Scenario: In the cloud only

- **WHEN** disk lacks the file and the cloud store holds a verified copy
- **THEN** the file is pulled from the cloud to disk and no ODP request is made

### Requirement: Fill missing stores

A held copy in one store SHALL be copied to each configured store that lacks it, with no ODP
request.

#### Scenario: Disk has it, cloud doesn't

- **WHEN** the cloud store is on, disk holds a verified copy, and the cloud store lacks the file
- **THEN** the file is uploaded from disk and no ODP request is made

### Requirement: Cloud records

A cloud object SHALL carry the disk record's fields as object metadata, written in the same upload
as its body, and only for a file that passed the download checks or held-file verification.

#### Scenario: Metadata matches the sidecar

- **WHEN** a held file with a sidecar is uploaded
- **THEN** the object's metadata holds the sidecar's `path`, `filesize`, `sha256`, `lastmodified`,
  `verifiedat`, and `arrived`

### Requirement: Cloud verification

A cloud copy SHALL count as held only when its object size equals its metadata's `filesize`, and
that equals the expected size (a disk record's, else the listing's), checked without reading the
body. A cloud copy that disagrees SHALL be flagged `bad` and SHALL NOT trigger an ODP download.

#### Scenario: Metadata mismatch

- **WHEN** the cloud store holds an object whose size disagrees with the listing
- **THEN** no ODP request is made for it, it's reported `bad`, and the run exits 2 at the end

### Requirement: Done in every store

A file SHALL count as done only when it's held in every configured store. A failed upload SHALL
leave the file where it is and report it not done, and the next run SHALL upload it with no ODP
request.

#### Scenario: Upload fails

- **WHEN** a file is downloaded and verified but its upload fails
- **THEN** the run reports it not done and the file stays on disk or in staging

### Requirement: Staging-only runs

With the cloud store on and no disk store, a run SHALL keep at most one file in staging, upload it,
verify the upload, and then delete the staged copy.

#### Scenario: Small-disk runner

- **WHEN** a run with only the cloud store downloads two files
- **THEN** each is uploaded and verified, and staging is empty at the end

### Requirement: Cloud credentials

The cloud store's access keys SHALL come from environment variables only, and SHALL never appear in
config files, logs, or error output.

#### Scenario: Missing credentials

- **WHEN** the cloud store is on and its credential variables aren't set
- **THEN** the run stops before any request, stderr names the missing variables, and the exit code
  is 1

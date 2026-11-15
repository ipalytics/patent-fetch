# Spec Delta

## Purpose

Where downloaded files are kept, the order stores are checked before an ODP request, how a file is
verified in each store, and when a file counts as done.

> **THIS NEEDS MORE EXPLORE/PLAN.** Only the behavior settled in design.md is specified here. Still
> open (design.md, Open Questions 2–4): the cloud store's CLI and environment variable names, the
> cloud key layout and its mapping from disk names, the local-copy retention setting, and a
> non-USPTO source for testing. Revisit these requirements and add the missing ones before writing
> tasks.md.

## ADDED Requirements

### Requirement: Configured stores

Local disk SHALL always be a store. A cloud store (Cloudflare R2, through its S3-compatible API)
SHALL be optional and off by default. With the cloud store off, the tool SHALL make no cloud
requests and SHALL be fully usable with disk alone.

#### Scenario: Default is disk only

- **WHEN** the user downloads a file without turning the cloud store on
- **THEN** the file is kept on disk and no cloud request is made

#### Scenario: Cloud store on

- **WHEN** the user downloads a file with the cloud store on
- **THEN** the file is kept on disk and in the cloud store

### Requirement: Read order before ODP

Before any ODP request for a file, the tool SHALL look for a verified copy on disk, then in the
cloud store if it's on. The order SHALL be fixed. ODP SHALL be asked only when no configured store
holds a verified copy, and then, when the download ledger is on, only if it allows it.

#### Scenario: On disk

- **WHEN** disk holds a verified copy of the file
- **THEN** no ODP request is made and the ledger records no attempt

#### Scenario: In the cloud only

- **WHEN** disk lacks the file and the cloud store holds a verified copy
- **THEN** the file is pulled from the cloud to disk and no ODP request is made

#### Scenario: In no store

- **WHEN** no configured store holds a verified copy and the ledger is off or allows a download
- **THEN** the file is downloaded from ODP

#### Scenario: Ledger refuses

- **WHEN** no configured store holds a verified copy, the ledger is on, and it refuses the file
- **THEN** no ODP request is made and the run reports the file as refused

### Requirement: Fill missing stores

A verified copy found in one store SHALL be copied to any configured store that lacks it. A file
held in any configured store SHALL never be downloaded from ODP again to fill another store.

#### Scenario: Disk has it, cloud doesn't

- **WHEN** the cloud store is on, disk holds a verified copy, and the cloud store lacks the file
- **THEN** the file is uploaded from disk and no ODP request is made

### Requirement: Disk staging and verification

A download from ODP SHALL land on disk as a `.part` file. It SHALL be checked against the response's
`Content-Length` and the listing's size, and tested as a valid zip, before it's renamed to its final
name. Only a renamed, verified file SHALL be uploaded to the cloud store.

#### Scenario: Size mismatch

- **WHEN** a downloaded `.part` file's size differs from the listing's size
- **THEN** it isn't renamed or uploaded and the run reports the failure

#### Scenario: Corrupt zip

- **WHEN** a downloaded `.part` file fails the zip test
- **THEN** it isn't renamed or uploaded and the run reports the failure

### Requirement: Cloud verification

Each cloud object SHALL carry the file's sha256, the listing's size, the product, and the date as
object metadata. A cloud copy SHALL count as verified only when its size and sha256 metadata match
the expected file, checked without reading the object's body. A cloud object whose metadata
disagrees with the listing SHALL stop the run for that file with a report, and SHALL NOT trigger an
ODP download.

#### Scenario: Metadata mismatch

- **WHEN** the cloud store holds an object for the file whose size disagrees with the listing
- **THEN** the run reports the mismatch for that file and makes no ODP request for it

### Requirement: Done in every store

A file SHALL count as done only when it's verified in every configured store. A failed upload
after a verified download SHALL leave the file on disk and be reported, and the next run SHALL
upload it without an ODP request.

#### Scenario: Upload fails

- **WHEN** a file is downloaded and verified on disk but the upload to the cloud store fails
- **THEN** the run reports the file as not done and the file stays on disk

#### Scenario: Next run after a failed upload

- **WHEN** the next run reaches that file
- **THEN** it's uploaded from disk and no ODP request is made

### Requirement: Cloud credentials

The cloud store's access keys SHALL come from environment variables only. They SHALL never appear
in config files, logs, or error output.

#### Scenario: Missing credentials

- **WHEN** the cloud store is on and its credential environment variables aren't set
- **THEN** the run stops before any request, stderr names the missing variables, and the exit code
  is 1

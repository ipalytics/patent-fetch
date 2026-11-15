# Spec Delta

## Purpose

Where downloaded files are kept, the order stores are checked before an ODP request, how a file is
verified in each store, and when a file counts as done.

> **THIS NEEDS MORE EXPLORE/PLAN.** Only the behavior settled in design.md is specified here. Still
> open (design.md, Open Questions 2–6): the cloud store's CLI and environment variable names, the
> cloud key layout and its mapping from disk names, the local-copy retention setting, a non-USPTO
> source for testing, the disk layout, and how deep the zip test goes. Revisit these requirements
> and add the missing ones before writing tasks.md.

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

### Requirement: File records

Each verified file SHALL have a record in every store that holds it: on disk, a sidecar
`<file>.json` next to the file; in the cloud store, the object's metadata. A record SHALL hold the
listing's `fileSize`, the file's sha256, the listing's `fileLastModifiedDateTime`, when the file was
verified, and how it arrived (`api` or `manual`). A record SHALL be written only after the file
passed the listing check (size and zip test), and SHALL NOT be kept in the download ledger.

#### Scenario: Record after a download

- **WHEN** a downloaded file passes its size and zip checks and is renamed
- **THEN** its sidecar is written with `arrived: "api"`, and its cloud object, if uploaded, carries
  the same fields as metadata

### Requirement: Expected size from the listing

A held file with no record SHALL be checked against the `fileSize` in ODP's product listing for its
product and date. A file with a record SHALL be checked against the record, with no listing call. A
listing call SHALL NOT count as a download attempt. An HTTP 429 on it SHALL stop the run, and with
the download ledger on, block the key as any non-download 429 does.

#### Scenario: Held file with no record

- **WHEN** disk holds a file at its final path with no sidecar
- **THEN** the run fetches the product listing, checks the file against its `fileSize` and the zip
  test, and on success writes its sidecar, with no ODP download

#### Scenario: Held file with a record

- **WHEN** disk holds a file with a sidecar
- **THEN** the file is checked against the sidecar and no listing call is made for it

### Requirement: Held file verification

A file found at its final disk path SHALL count as verified only when its size matches the expected
size (its record's, else the listing's) and it passes the zip test. Being present SHALL NOT be
enough. A held file that fails SHALL be left in place, SHALL NOT trigger an ODP download, and SHALL
be flagged: stderr names the file, its path, and why it failed (size or zip test), and the run exits
2 at the end, as it does for a file the ledger skips.

#### Scenario: Held file passes

- **WHEN** disk holds a file at its final path with the expected size, and it passes the zip test
- **THEN** it counts as a verified copy

#### Scenario: Held file fails

- **WHEN** disk holds a file at its final path whose size differs from the expected size
- **THEN** the run makes no ODP request for it, leaves it in place, names it and the reason on
  stderr, goes on to other files, and exits 2 at the end

### Requirement: Manual downloads

A file downloaded by hand from its ODP website page (`webUrl`) and saved at its final disk path
SHALL be treated like any held file: verified on disk, given a record with `arrived: "manual"`,
copied to the cloud store if it's on, with no ODP download and no ledger record.

#### Scenario: File saved from the website

- **WHEN** the ledger refused a file, and the user downloads it from its `webUrl` in a browser and
  saves it at its final disk path
- **THEN** the next run verifies it against the listing, writes its sidecar, uploads it if the cloud
  store is on, makes no ODP download for it, and appends nothing to the ledger

### Requirement: Cloud verification

A cloud copy SHALL count as verified only when its object size matches its metadata's `fileSize`
and that matches the expected size (the disk record's, else the listing's), checked with a `head`
call, without reading the object's body. Its metadata is trusted because it's written only after
the listing check. A cloud object that disagrees SHALL be flagged for that file the same way as a
held file that fails, and SHALL NOT trigger an ODP download.

#### Scenario: Metadata mismatch

- **WHEN** the cloud store holds an object for the file whose size disagrees with the listing
- **THEN** the run makes no ODP request for it, names it and the mismatch on stderr, goes on to
  other files, and exits 2 at the end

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

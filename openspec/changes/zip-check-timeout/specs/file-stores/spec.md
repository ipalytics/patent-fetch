## MODIFIED Requirements

### Requirement: Bad copies are flagged, never replaced

A held file that fails its check, or whose record is unreadable or names a different `path` than
the file's listing path, SHALL be left in place with its record. The run SHALL make no download
for it, name the file and the reason on stderr, go on to other files, and exit 2 at the end. An
error reading the file during its check SHALL NOT flag it: the run SHALL stop as an unexpected
error, leaving the file in place and writing no record.

#### Scenario: Truncated held file

- **WHEN** the store holds a file smaller than its record's `filesize`
- **THEN** it's reported `bad` with reason `size`, nothing is downloaded or deleted, and the run
  exits 2 at the end

#### Scenario: Unreadable record

- **WHEN** a held file's `.json` record isn't valid JSON
- **THEN** it's reported `bad` with reason `record`, and nothing is downloaded or rewritten

#### Scenario: Record copied from another file

- **WHEN** `ipg240102.zip`'s `.json` record says `path: "PTGRXML/2024/ipg240109.zip"`
- **THEN** it's reported `bad` with reason `record`, and no listing or download request is made

#### Scenario: Read error while checking a saved file

- **WHEN** a file in the store with no record matches the listing's size, and reading it fails
  with an I/O error during its zip test
- **THEN** it isn't reported `bad`, no record is written, the file stays in place, stderr starts
  `patent-fetch: unexpected error:`, and the run exits 1

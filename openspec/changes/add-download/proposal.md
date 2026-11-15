# Proposal

## Why

The tool can list ODP bulk files and count download attempts, but it can't download anything yet.
Each file allows 20 downloads per API key per year, so the first download command must reuse every
file already on disk, verify what it fetches, and never spend quota to "fix" a file it already has.

## What Changes

- New `download` command. It takes the same range flags as `list`, keeps files in a disk store, and
  runs each ODP download through the existing ledger when it's on.
- Disk store at `<store-dir>/<source>/<product>/<year>/<file>`, lowercased, with a `<file>.json`
  sidecar record (listing size, our sha256, listing date, how it arrived).
- Files are fetched into a staging directory, separate from the store, then verified (size against
  `Content-Length` and the listing, zip test) before they're moved into the store.
- Before reserving a download, the run checks free space in staging, so a full disk can't spend
  quota.
- Files already on disk are checked, not fetched. A file with no record, such as one downloaded by
  hand from the ODP website, is checked against ODP's product listing and adopted with no download.
- A file that fails a check, or whose listing entry changed, is flagged and left alone (exit 2),
  never downloaded again automatically.
- `download --check` reports each file as held, adoptable, missing, or bad, with no downloads and no
  writes, so a user can confirm a complete set.
- New `docs/downloads.md`: the layout, what "done" means, what to do for each kind of stop, and how
  to reach a complete set. Linked from the README.

## Out of scope

- Cloud stores (R2) and more than one store. That's `add-cloud-store`, which builds on this
  change's records, layout, and staging.
- A config file or named store instances.
- Resuming a partial download. A failed download restarts from zero.
- Files the catalog doesn't know about (revisions posted after the snapshot, DTDs, other products).
- Checking file contents beyond the zip test, such as the APS `HHHHHT` header.
- A per-run file cap (`--max-files`). Date slices cover small runs for now.

## Capabilities

### New Capabilities

- `file-download`: the `download` command: which files it covers, ODP listing and download
  requests, pacing, the free-space check, checks on a fetched file, per-file results, exit codes,
  and `--check`.
- `file-stores`: where files are kept, the disk layout, staging, file records, and how a held file
  is verified, adopted, or flagged. `add-cloud-store` extends it.

### Modified Capabilities

None. The ledger's rules apply as written. `download` is the command they describe.

## Impact

- `bin/patent-fetch.mjs`: the `download` command and its flags.
- New `lib/` modules for the ODP client, the disk store and records, staging, and zip checks. No new
  dependencies: zip checks use `node:zlib`, and free space uses `fs.statfs`.
- Listing calls for products with an unrecorded file in range. They use the API's general quota,
  not a file's downloads.
- `docs/downloads.md` (new), and short links from `README.md` and `docs/ledger.md`.

# Design

## Context

See proposal.md for why. `add-download` already splits facts from decisions. `probe` in
`lib/store/disk.mjs` reports what's at a store path, and the store-agnostic `judge` decides. The
rest of the disk store is called inline in `lib/actions/download.mjs`: `join(storeDir, ...)`,
`writeRecord`, `moveIntoStore`, `checkSpace`, and the store path in the capped-file message.

## Goals / Non-Goals

**Goals:**

- The download run touches a store only through the contract.
- Disk is a full implementation of the contract, which proves the contract works.
- `add-cloud-store` adds an S3 store, and a later non-S3 store adds a module, a registry entry, and
  nothing in the core.

**Non-Goals:**

- Loading store modules by package name or path, and a plugin API doc for third parties.
- Changing how disk verifies, adopts, or stages anything.

## Decisions

### The store contract

`lib/store/store.mjs` holds the contract as JSDoc typedefs, plus `STORE_API = 1`.

```
StoreModule
  apiVersion   1
  create({ location, env }) -> Store    validate config, throw UsageError; no I/O

Store
  kind         "disk"                   one store per kind per run
  location     printable, never a secret
  probe({ source, path, signal? }) -> Probe     facts only, never writes
  get({ rel, to, signal })                      copy the file into `to` (local path)
  put({ rel, from, record, signal })            copy `from` and its record in;
                                                never replaces: throws code EEXIST
  local?(rel) -> string                         the file's local path, for stores that have one
  adopt?({ rel, record })                       record a file already in place
  prepare?({ size }) -> SpaceCheck              room for one file of `size`
```

- **`Probe` stays the disk shape.** `{ present, size, record, recordError, structure }`. A store
  that can't check zip structure without reading the body reports `structure: null`, which `judge`
  already skips. So `judge` stays the one rule for every store.
- **`put` copies and never consumes `from`.** The core owns staging, so it deletes the staged file
  after every store's `put` succeeds. Disk's `put` hard-links, or copies across filesystems,
  keeping today's no-replace behavior and writing the record after the file. Alternative: let disk's
  `put` move the file, which saves a link and unlink. That's rejected because then a second store's
  `put` would read from the first store's copy, so fill order would change behavior.
- **`get` exists now but has no caller until `add-cloud-store`.** It's included so disk is a
  complete store, and it's tested on its own, including that `signal` stops it.
- **Every call that reads or copies a file takes `signal`.** A first Ctrl-C ends a probe's zip
  structure check, and a second ends a copy into or out of the store. Disk's `put` doesn't stop
  between the file and its record, since a file with no record would later be adopted as a manual
  save.
- **Optional abilities instead of disk checks.** The core asks whether `local` and `adopt` exist,
  not whether the store is disk. Adoption needs `local`, since the full zip test and hash read a
  local file. The capped-file message uses `local` for "save it at".

### Staging stays in the core

Every check that matters (listing size, full zip test, sha256) needs the bytes on local disk.
Staging is where downloads, and later pulls from a cloud store, are checked before any store gets
them. Default staging stays `<store-dir>/.staging`. The core checks staging's free space, plus
whatever the store reports through `prepare`. A store with no `local` path has no default, so a
download run with one needs `--staging-dir`, checked before the ledger opens. A `--check` run stages
nothing and doesn't need it.

### A registry of built-in stores, chosen by scheme

`lib/store/registry.mjs` maps scheme to a lazy `import()` of a module in `lib/store/`. That map is
the only routing table: a module doesn't list its schemes, since reading them would mean importing
every module up front.

```
--store /Volumes/pat/store      no scheme        -> disk
--store file:///Volumes/pat     file:            -> disk
--store s3://bucket/raw         s3:              -> (add-cloud-store)
--store ftp://x                 unknown          -> UsageError "--store: unknown store scheme ftp"
```

- **A location is a URI, not flags.** `parseArgs` runs with `strict: true`, so a store can't add
  its own flags. The location carries the store's non-secret config, and secrets come from the
  environment. This also keeps the CLI's option list fixed as stores are added.
- **A scheme needs at least two characters,** so `C:\store` on Windows is a path.
- **The registry checks `apiVersion`.** A mismatch is a programming error here, but it's what makes
  moving stores to outside packages safe later.
- **Alternative: loading by package name now** (`--store-module patent-fetch-store-x`). This is
  deferred. The contract isn't published yet (see AGENTS.md on `lib/`), and nothing outside the
  repo needs it.

### Environment: `.env.example`, no loader

`.env.example` lists `USPTO_API_KEY`, `PATENT_FETCH_STORE_DIR`, `PATENT_FETCH_LEDGER_DIR`, and
`PATENT_FETCH_HOST`, each with a comment and an empty or example value. `.gitignore` already
ignores `.env` and `.env.*` except `.env.example`. The tool reads only `process.env`:

```
node --env-file=.env bin/patent-fetch.mjs download --year 2024           # plain file
op run --env-file .env.op -- node --env-file=.env bin/patent-fetch.mjs ...  # plus 1Password refs
```

A variable already in the environment wins over Node's `--env-file`, so `op run`'s secrets win.

Alternative: the tool's own `--env-file` flag. That's deferred to its own change,
`add-env-file`, since it's new behavior and this change keeps behavior fixed.

### Quota and cost

| Request | Cost                                                         |
| ------- | ------------------------------------------------------------ |
| Any     | Unchanged. This change adds and removes no upstream request. |

## Risks / Trade-offs

- [The 600-line run changes shape with no behavior change, so regressions hide] → The existing
  download, staging, store, and signal tests must pass unchanged, except for the `--store:` error
  text. The contract gets its own suite run against disk, which `add-cloud-store` reuses for S3.
- [The contract is designed with one implementation] → `add-cloud-store` is drafted against it, so
  S3's needs (no local path, `head`-only probe, metadata records) are already in the shape.
- [The missing-store error moves from `--store-dir:` to `--store:`] → Scripts that match on the
  text break. It's a usage error that exits 1 either way.

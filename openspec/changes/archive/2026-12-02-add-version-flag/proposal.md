# Proposal: `--version`

## Why

A published CLI needs a way to report which release is installed, for bug reports and scripts.

## What Changes

- `patent-fetch --version` prints the package version from `package.json` to stdout and exits 0.
- The top-level usage lists it.

## Out of scope

- `--version` on subcommands, and a short flag (`-v` is `--verbose` on `download`).

## Capabilities

### Modified Capabilities

- `cli`: adds a version requirement.

## Impact

- Code: `bin/patent-fetch.mjs`. Tests: `test/cli.test.mjs`.

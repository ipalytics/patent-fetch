# Proposal: Colors on a terminal

## Why

Warnings, errors, and results are all plain text, so a bad file or a stop is easy to miss in a long
run's output.

## What Changes

- Color stderr lines and the per-file `state` on stdout when the stream is a terminal that supports
  color. Node's `util.styleText` decides, so `NO_COLOR`, `NODE_DISABLE_COLORS`, and `FORCE_COLOR`
  are honored, and a pipe or file stays plain. Each stream is decided on its own. `FORCE_COLOR`
  colors only stderr off a terminal, so stdout results stay valid JSON lines wherever they go.
- No new dependencies, no flag.

## Capabilities

### Modified Capabilities

- `cli`: adds a terminal colors requirement.

## Impact

- Code: `lib/progress.mjs` (`supportsColor`, `formatLine`, reporter colors) and `bin/patent-fetch.mjs`.
- Docs: `docs/downloads.md`.

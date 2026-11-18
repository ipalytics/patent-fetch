# Tasks

## 1. Colors

- [x] 1.1 Add `supportsColor`, `formatLine`, and reporter colors in `lib/progress.mjs`, and use
      them for the CLI's warnings and final error. Unit-test escape codes with fake streams.
- [x] 1.2 Document colors in `docs/downloads.md`.
- [x] 1.3 `npm run check` passes.

## 2. Plain JSON on stdout

- [x] 2.1 Color stdout only when it is a terminal, so `FORCE_COLOR` can't put escape codes in piped
      or redirected JSON lines. Add a CLI test with `FORCE_COLOR=1`: every stdout line parses as
      JSON and stderr is colored. Update the `FORCE_COLOR` sentence in `docs/downloads.md`.
- [x] 2.2 `npm run check` passes.

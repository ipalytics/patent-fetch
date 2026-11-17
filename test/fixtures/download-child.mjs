// A download run for the signal tests: the files in range, fetched from a fake ODP the parent test
// runs, through `to` (default 2024-01-02). The ledger is off unless a ledger directory is given
// (pass "" for none), with host `a`. The parent waits for the `.part` to appear, then signals.
//
// With mode `stuck`, the zip test after a download never reads, and the child prints
// `checking (test)` to stderr when it starts. `stuck-1s` does the same with `--stall-timeout 1s`.
// Usage: node download-child.mjs <store-dir> <api-base> [to] [ledger-dir] [mode]

/* oxlint-disable no-console -- the test reads stdout and stderr */

import { Readable } from "node:stream";

import { download } from "../../lib/actions/download.mjs";
import { checkFull } from "../../lib/zip.mjs";

const [storeDir = "", apiBase = "", to = "2024-01-02", ledgerDir = "", mode = ""] =
  process.argv.slice(2);
const stuck = mode.startsWith("stuck");

/** @type {typeof checkFull} */
const stuckCheck = (opts) => {
  console.error("checking (test)");
  return checkFull({ ...opts, openStream: () => new Readable({ read() {} }) });
};

try {
  await download({
    from: "2024-01-02",
    to,
    today: "2026-11-15",
    storeDir,
    ledgerDir: ledgerDir || undefined,
    host: ledgerDir ? "a" : undefined,
    stallTimeout: mode === "stuck-1s" ? "1s" : undefined,
    env: { USPTO_API_KEY: "test-key-0123456789" },
    apiBase,
    onResult: (r) => console.log(JSON.stringify(r)),
    warn: (m) => console.error(m),
    checkZip: stuck ? stuckCheck : undefined,
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = err instanceof Error && err.name === "StopError" ? 2 : 1;
}

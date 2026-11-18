// A download run for the signal tests: the files in range, fetched from a fake ODP the parent test
// runs, through `to` (default 2024-01-02). The ledger is off unless a ledger directory is given
// (pass "" for none), with host `a`. The parent waits for the `.part` to appear, then signals.
//
// With mode `stuck`, the zip test after a download never reads, and the child prints
// `checking (test)` to stderr when it starts. `stuck-1s` does the same with `--stall-timeout 1s`.
// Usage: node download-child.mjs <store-dir> <api-base> [to] [ledger-dir] [mode]

/* oxlint-disable no-console -- the test reads stdout and stderr */

import { download } from "../../lib/actions/download.mjs";
import { stuckCheck } from "../helpers.mjs";

const [storeDir = "", apiBase = "", to = "2024-01-02", ledgerDir = "", mode = ""] =
  process.argv.slice(2);
const stuck = mode.startsWith("stuck");

/** @type {typeof stuckCheck} */
const announcedStuckCheck = (opts) => {
  console.error("checking (test)");
  return stuckCheck(opts);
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
    checkZip: stuck ? announcedStuckCheck : undefined,
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = err instanceof Error && err.name === "StopError" ? 2 : 1;
}

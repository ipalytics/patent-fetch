// A download run for the signal tests: the files in range, fetched from a fake ODP the parent test
// runs, through `to` (default 2024-01-02). The ledger is off unless a ledger directory is given,
// with host `a`. The parent waits for the `.part` to appear, then signals.
// Usage: node download-child.mjs <store-dir> <api-base> [to] [ledger-dir]

/* oxlint-disable no-console -- the test reads stdout and stderr */

import { download } from "../../lib/actions/download.mjs";

const [storeDir = "", apiBase = "", to = "2024-01-02", ledgerDir] = process.argv.slice(2);

try {
  await download({
    from: "2024-01-02",
    to,
    today: "2026-11-15",
    storeDir,
    ledgerDir,
    host: ledgerDir ? "a" : undefined,
    env: { USPTO_API_KEY: "test-key-0123456789" },
    apiBase,
    onResult: (r) => console.log(JSON.stringify(r)),
    warn: (m) => console.error(m),
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = err instanceof Error && err.name === "StopError" ? 2 : 1;
}

// A download run with the ledger off, for the signal tests: one file, ipg240102.zip, fetched from
// a fake ODP the parent test runs. The parent waits for the `.part` to appear, then signals.
// Usage: node download-child.mjs <store-dir> <api-base>

/* oxlint-disable no-console -- the test reads stdout and stderr */

import { download } from "../../lib/actions/download.mjs";

const [storeDir = "", apiBase = ""] = process.argv.slice(2);

try {
  await download({
    from: "2024-01-02",
    to: "2024-01-02",
    today: "2026-11-15",
    storeDir,
    env: { USPTO_API_KEY: "test-key-0123456789" },
    apiBase,
    onResult: (r) => console.log(JSON.stringify(r)),
    warn: (m) => console.error(m),
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = err instanceof Error && err.name === "StopError" ? 2 : 1;
}

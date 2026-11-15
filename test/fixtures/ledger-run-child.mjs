// A download run for the signal tests: one attempt whose fake sender hangs until aborted, or
// ignores the abort with `ignore`. Prints "sending" once the request is "in flight".
// Usage: node ledger-run-child.mjs <ledger-dir> [ignore]

/* oxlint-disable no-console -- the test reads stdout and stderr */

import { openLedger } from "../../lib/ledger.mjs";
import { withRun } from "../../lib/ledger/run.mjs";

const [ledgerDir = "", mode] = process.argv.slice(2);

const ledger = await openLedger({ ledgerDir, host: "a", warn: (m) => console.error(m) });
try {
  await withRun({
    ledger,
    fn: ({ attempt }) =>
      attempt({
        file: "PTGRXML/ipg240102.zip",
        path: "PTGRXML/2024/ipg240102.zip",
        send: ({ signal }) =>
          new Promise((_, reject) => {
            const keepAlive = setInterval(() => {}, 1000);
            if (mode !== "ignore") {
              signal.addEventListener("abort", () => {
                clearInterval(keepAlive);
                reject(new Error("aborted"));
              });
            }
            console.log("sending");
          }),
      }),
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = err instanceof Error && err.name === "StopError" ? 2 : 1;
}

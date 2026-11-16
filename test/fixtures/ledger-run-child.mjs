// A download run for the signal tests: one attempt whose fake sender hangs until aborted. With
// `ignore` it ignores the abort, and with `finish` it also succeeds once a line arrives on stdin.
// Prints "sending" once the request is "in flight".
// Usage: node ledger-run-child.mjs <ledger-dir> [ignore|finish]

/* oxlint-disable no-console -- the test reads stdout and stderr */

import { once } from "node:events";

import { openLedger } from "../../lib/ledger.mjs";
import { withRun } from "../../lib/ledger/run.mjs";
import { withStop } from "../../lib/stop.mjs";

const [ledgerDir = "", mode] = process.argv.slice(2);

const ledger = await openLedger({ ledgerDir, host: "a", warn: (m) => console.error(m) });
try {
  await withStop({
    warn: (m) => console.error(m),
    fn: (stop) =>
      withRun({
        ledger,
        stop,
        fn: ({ attempt }) =>
          attempt({
            file: "PTGRXML/ipg240102.zip",
            path: "PTGRXML/2024/ipg240102.zip",
            send: ({ signal }) =>
              stop.track({
                name: "ipg240102.zip",
                fn: () =>
                  new Promise((resolve, reject) => {
                    const keepAlive = setInterval(() => {}, 1000);
                    if (mode !== "ignore") {
                      signal.addEventListener("abort", () => {
                        clearInterval(keepAlive);
                        reject(new Error("aborted"));
                      });
                    }
                    if (mode === "finish") {
                      once(process.stdin, "data").then(() => {
                        clearInterval(keepAlive);
                        process.stdin.destroy();
                        resolve({ result: "ok", detail: { bytes: 10 } });
                      });
                    }
                    console.log("sending");
                  }),
              }),
          }),
      }),
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = err instanceof Error && err.name === "StopError" ? 2 : 1;
}

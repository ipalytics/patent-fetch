import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { fakeOdp, listingFile, listingPage, tempDir } from "./helpers.mjs";
import { zipBytes } from "./zips.mjs";

const CHILD = join(import.meta.dirname, "fixtures", "download-child.mjs");
const PATH = "PTGRXML/2024/ipg240102.zip";

/** @param {string} path */
const exists = (path) =>
  access(path).then(
    () => true,
    () => false,
  );

describe("download: signals", () => {
  test("SIGINT mid-download with the ledger off deletes the .part and exits 2", async (t) => {
    const zip = await zipBytes({ entries: [{ name: "a.xml", data: "<xml>".repeat(400) }] });
    const odp = await fakeOdp(({ apiBase, signedBase }) => ({
      api: {
        "/api/v1/datasets/products/PTGRXML": {
          json: listingPage({
            product: "PTGRXML",
            files: [listingFile({ apiBase, path: PATH, fileSize: zip.length })],
          }),
        },
        [`/api/v1/datasets/products/files/${PATH}`]: {
          status: 302,
          headers: { location: `${signedBase}/s/${PATH}` },
        },
      },
      signed: { [`/s/${PATH}`]: { body: zip.subarray(0, 100), hang: true } },
    }));
    t.after(odp.close);
    const storeDir = await tempDir();
    const part = join(storeDir, ".staging", "ipg240102.zip.part");

    const child = spawn(process.execPath, [CHILD, storeDir, odp.apiBase], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    let stdout = "";
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    const exited = once(child, "exit");
    // The listing waits 1 s between its two pages, so allow a few seconds for the download to start.
    for (let i = 0; i < 200 && !(await exists(part)); i++) {
      await delay(25);
    }
    assert.equal(await exists(part), true);

    child.kill("SIGINT");
    const [code] = await exited;

    assert.equal(code, 2);
    assert.equal(
      stderr,
      "ledger off; per-file download quota is not tracked\ninterrupted by SIGINT; stopped the run\n",
    );
    assert.equal(stdout, "");
    assert.deepEqual(await readdir(join(storeDir, ".staging")), []);
    assert.equal(await exists(join(storeDir, "uspto", "ptgrxml", "2024", "ipg240102.zip")), false);
  });
});

import assert from "node:assert/strict";
import { access, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";

import {
  SPACE_MARGIN,
  checkSpace,
  moveIntoStore,
  partPath,
  removePart,
} from "../lib/store/staging.mjs";
import { put, tempDir } from "./helpers.mjs";

/** @param {string} path */
const exists = (path) =>
  access(path).then(
    () => true,
    () => false,
  );

describe("staging files", () => {
  test("partPath names <file>.part in staging", () => {
    assert.equal(
      partPath({ stagingDir: "/s/.staging", file: "ipg240102.zip" }),
      "/s/.staging/ipg240102.zip.part",
    );
  });

  test("removePart deletes a leftover, and is fine when there's none", async () => {
    const path = join(await tempDir(), "ipg240102.zip.part");
    await writeFile(path, "old bytes");

    await removePart(path);
    await removePart(path);

    assert.equal(await exists(path), false);
  });

  test("moveIntoStore moves a file into a new directory and leaves nothing behind", async () => {
    const root = await tempDir();
    const from = join(root, ".staging", "ipg240102.zip.part");
    const to = join(root, "uspto", "ptgrxml", "2024", "ipg240102.zip");
    await put({ path: from, text: "zip bytes" });

    await moveIntoStore({ from, to });

    assert.equal(await readFile(to, "utf8"), "zip bytes");
    assert.deepEqual(await readdir(join(root, ".staging")), []);
    assert.deepEqual(await readdir(join(root, "uspto", "ptgrxml", "2024")), ["ipg240102.zip"]);
  });

  test("moveIntoStore never replaces a file already at the target", async () => {
    const root = await tempDir();
    const from = join(root, ".staging", "ipg240102.zip.part");
    const to = join(root, "uspto", "ptgrxml", "2024", "ipg240102.zip");
    await put({ path: from, text: "downloaded" });
    await put({ path: to, text: "saved by hand" });

    await assert.rejects(moveIntoStore({ from, to }), { code: "EEXIST" });

    assert.equal(await readFile(to, "utf8"), "saved by hand");
    assert.equal(await readFile(from, "utf8"), "downloaded");
    assert.deepEqual(await readdir(join(root, "uspto", "ptgrxml", "2024")), ["ipg240102.zip"]);
  });
});
describe("checkSpace", () => {
  /**
   * @param {Record<string, { dev: number, bavail: number }>} dirs
   */
  const fakeFs = (dirs) => {
    /** @type {string[]} */
    const statfsCalls = [];
    /** @param {string} path */
    const get = (path) => {
      const dir = dirs[path];
      if (!dir) {
        throw new Error(`unexpected path ${path}`);
      }

      return dir;
    };

    return {
      statfsCalls,
      /** @param {string} path */
      stat: async (path) => ({ dev: get(path).dev }),
      /** @param {string} path */
      statfs: async (path) => {
        statfsCalls.push(path);
        return { bavail: get(path).bavail, bsize: 1 };
      },
    };
  };

  test("passes with exactly size + 256 MiB free, and fails one byte short", async () => {
    const size = 1000;
    const enough = fakeFs({
      st: { dev: 1, bavail: size + SPACE_MARGIN },
      s: { dev: 1, bavail: 0 },
    });
    const short = fakeFs({
      st: { dev: 1, bavail: size + SPACE_MARGIN - 1 },
      s: { dev: 1, bavail: 0 },
    });

    assert.equal(SPACE_MARGIN, 268_435_456);
    assert.deepEqual(await checkSpace({ stagingDir: "st", storeDir: "s", size, ...enough }), {
      ok: true,
    });
    assert.deepEqual(enough.statfsCalls, ["st"]);
    assert.deepEqual(await checkSpace({ stagingDir: "st", storeDir: "s", size, ...short }), {
      ok: false,
      dir: "st",
      free: 268_436_455,
      need: 268_436_456,
    });
  });

  test("also checks the store when it's on another filesystem", async () => {
    const fs = fakeFs({ st: { dev: 1, bavail: 2 ** 40 }, s: { dev: 2, bavail: 5 } });

    assert.deepEqual(await checkSpace({ stagingDir: "st", storeDir: "s", size: 10, ...fs }), {
      ok: false,
      dir: "s",
      free: 5,
      need: 268_435_466,
    });
    assert.deepEqual(fs.statfsCalls, ["st", "s"]);
  });

  test("reads real directories by default", async () => {
    const dir = await tempDir();

    assert.deepEqual(await checkSpace({ stagingDir: dir, storeDir: dir, size: 0 }), { ok: true });
  });
});

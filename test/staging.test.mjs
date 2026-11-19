import assert from "node:assert/strict";
import { access, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";

import {
  SPACE_MARGIN,
  copyIntoStore,
  copyNew,
  freeSpace,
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
});

/** @type {(from: string, to: string) => Promise<void>} A link that fails, like across disks. */
const crossDevice = async () => {
  throw Object.assign(new Error("EXDEV: cross-device link"), { code: "EXDEV" });
};

describe("copyIntoStore", () => {
  /** @returns {Promise<{ root: string, from: string, to: string, dir: string }>} */
  const paths = async () => {
    const root = await tempDir();
    const dir = join(root, "uspto", "ptgrxml", "2024");

    return {
      root,
      from: join(root, ".staging", "ipg240102.zip.part"),
      to: join(dir, "ipg240102.zip"),
      dir,
    };
  };

  for (const { name, link } of [
    { name: "a link", link: undefined },
    { name: "a copy across disks", link: crossDevice },
  ]) {
    test(`${name} lands the file in a new directory and leaves from in place`, async () => {
      const { root, from, to, dir } = await paths();
      await put({ path: from, text: "zip bytes" });

      await copyIntoStore({ from, to, link });

      assert.equal(await readFile(to, "utf8"), "zip bytes");
      assert.equal(await readFile(from, "utf8"), "zip bytes");
      assert.deepEqual(await readdir(join(root, ".staging")), ["ipg240102.zip.part"]);
      assert.deepEqual(await readdir(dir), ["ipg240102.zip"]);
    });

    test(`${name} never replaces a file already at the target`, async () => {
      const { from, to, dir } = await paths();
      await put({ path: from, text: "downloaded" });
      await put({ path: to, text: "saved by hand" });

      await assert.rejects(copyIntoStore({ from, to, link }), { code: "EEXIST" });

      assert.equal(await readFile(to, "utf8"), "saved by hand");
      assert.equal(await readFile(from, "utf8"), "downloaded");
      assert.deepEqual(await readdir(dir), ["ipg240102.zip"]);
    });
  }

  test("an abort during a copy across disks leaves nothing in the store", async () => {
    const { from, to, dir } = await paths();
    await put({ path: from, text: "zip bytes" });
    const stop = new AbortController();

    const copying = copyIntoStore({
      from,
      to,
      signal: stop.signal,
      link: async (a, b) => {
        stop.abort(new Error("stopped"));
        await crossDevice(a, b);
      },
    });

    const err = await copying.then(
      () => assert.fail("expected the copy to stop"),
      (/** @type {Error} */ e) => e,
    );
    assert.equal(err.name, "AbortError");
    assert.equal(/** @type {Error} */ (err.cause).message, "stopped");
    assert.deepEqual(await readdir(dir), []);
    assert.equal(await readFile(from, "utf8"), "zip bytes");
  });
});

describe("copyNew", () => {
  test("copies to a new file", async () => {
    const root = await tempDir();
    const from = join(root, "a");
    await writeFile(from, "bytes");

    await copyNew({ from, to: join(root, "b") });

    assert.equal(await readFile(join(root, "b"), "utf8"), "bytes");
  });

  test("keeps a file already at the target", async () => {
    const root = await tempDir();
    await writeFile(join(root, "a"), "new");
    await writeFile(join(root, "b"), "old");

    await assert.rejects(copyNew({ from: join(root, "a"), to: join(root, "b") }), {
      code: "EEXIST",
    });

    assert.equal(await readFile(join(root, "b"), "utf8"), "old");
  });

  test("an aborted copy deletes the partial target", async () => {
    const root = await tempDir();
    await writeFile(join(root, "a"), "bytes");

    await assert.rejects(
      copyNew({ from: join(root, "a"), to: join(root, "b"), signal: AbortSignal.abort() }),
      { name: "AbortError" },
    );

    assert.deepEqual(await readdir(root), ["a"]);
  });
});

describe("freeSpace", () => {
  test("passes with exactly size + 256 MiB free, and fails one byte short", async () => {
    const size = 1000;
    /** @param {number} bavail */
    const fs = (bavail) => async () => ({ bavail, bsize: 1 });

    assert.equal(SPACE_MARGIN, 268_435_456);
    assert.deepEqual(await freeSpace({ dir: "st", size, statfs: fs(size + SPACE_MARGIN) }), {
      ok: true,
    });
    assert.deepEqual(await freeSpace({ dir: "st", size, statfs: fs(size + SPACE_MARGIN - 1) }), {
      ok: false,
      dir: "st",
      free: 268_436_455,
      need: 268_436_456,
    });
  });

  test("reads a real directory by default", async () => {
    assert.deepEqual(await freeSpace({ dir: await tempDir(), size: 0 }), { ok: true });
  });
});

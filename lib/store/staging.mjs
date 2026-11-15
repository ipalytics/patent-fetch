// Staging: a download is written to `<file>.part` in its own directory, checked there, and only
// then moved into the store. Downloads are serial, so one file is staged at a time.

import { randomBytes } from "node:crypto";
import { copyFile, mkdir, rename, rm, stat, statfs } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

/** Room kept free beyond a file's size, for its record and other writers on a shared disk. */
export const SPACE_MARGIN = 256 * 1024 * 1024;

/**
 * @typedef {{ ok: true } | { ok: false, dir: string, free: number, need: number }} SpaceCheck
 *   `dir` is the first directory short of room
 */

/**
 * @param {{ stagingDir: string, file: string }} opts `file` is the store path's file name
 * @returns {string}
 */
export const partPath = ({ stagingDir, file }) => join(stagingDir, `${file}.part`);

/**
 * Delete a `.part` left by an earlier run, or by a failed download in this one.
 *
 * @param {string} path
 * @returns {Promise<void>}
 */
export const removePart = (path) => rm(path, { force: true });

/**
 * Move a checked file into the store. Across filesystems it's copied to a temp name beside the
 * target, renamed onto it, and the `.part` deleted, so the store never holds half a file.
 *
 * @param {{ from: string, to: string }} opts
 * @returns {Promise<void>}
 */
export const moveIntoStore = async ({ from, to }) => {
  await mkdir(dirname(to), { recursive: true });
  try {
    await rename(from, to);
    return;
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code !== "EXDEV") {
      throw err;
    }
  }

  const temp = join(dirname(to), `.${basename(to)}.${randomBytes(4).toString("hex")}.tmp`);
  try {
    await copyFile(from, temp);
    await rename(temp, to);
  } catch (err) {
    await rm(temp, { force: true });
    throw err;
  }

  await rm(from, { force: true });
};

/**
 * Check that staging, and the store when it's on another filesystem, each have `size` plus
 * `SPACE_MARGIN` bytes free. Both directories must exist.
 *
 * @param {{
 *   stagingDir: string,
 *   storeDir: string,
 *   size: number,
 *   statfs?: (path: string) => Promise<{ bavail: number | bigint, bsize: number | bigint }>,
 *   stat?: (path: string) => Promise<{ dev: number | bigint }>,
 * }} opts `statfs` and `stat` are injectable for tests
 * @returns {Promise<SpaceCheck>}
 */
export const checkSpace = async ({
  stagingDir,
  storeDir,
  size,
  statfs: statfsOf = statfs,
  stat: statOf = stat,
}) => {
  const need = size + SPACE_MARGIN;
  const [staging, store] = await Promise.all([statOf(stagingDir), statOf(storeDir)]);
  const dirs = staging.dev === store.dev ? [stagingDir] : [stagingDir, storeDir];

  for (const dir of dirs) {
    const { bavail, bsize } = await statfsOf(dir);
    const free = Number(bavail) * Number(bsize);

    if (free < need) {
      return { ok: false, dir, free, need };
    }
  }

  return { ok: true };
};

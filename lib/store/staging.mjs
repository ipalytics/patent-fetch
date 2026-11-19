// Staging: a download is written to `<file>.part` in its own directory, checked there, and only
// then moved into the store. Downloads are serial, so one file is staged at a time.

import { randomBytes } from "node:crypto";
import { copyFile, link, mkdir, rename, rm, stat, statfs } from "node:fs/promises";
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

/** @param {unknown} err */
const codeOf = (err) => /** @type {NodeJS.ErrnoException} */ (err).code;

/**
 * Give `from` the name `to` without replacing a file already there. A hard link fails atomically
 * with `EEXIST`. Where the filesystem has no hard links, it checks and then renames, so a file
 * created between the two is still replaced.
 *
 * @param {{ from: string, to: string }} opts
 */
const placeNew = async ({ from, to }) => {
  try {
    await link(from, to);
  } catch (err) {
    if (codeOf(err) !== "EPERM" && codeOf(err) !== "ENOTSUP") {
      throw err;
    }

    const taken = await stat(to).then(
      () => true,
      (statErr) => (codeOf(statErr) === "ENOENT" ? false : Promise.reject(statErr)),
    );
    if (taken) {
      throw Object.assign(new Error(`EEXIST: ${to} already exists`), { code: "EEXIST" });
    }

    await rename(from, to);
    return;
  }

  await rm(from, { force: true });
};

/**
 * Copy a checked file into the store, never replacing a file already at `to`, and leave `from` in
 * place. It's a hard link where it can be. Otherwise it's copied to a temp name beside the target
 * first, so the store never holds half a file.
 *
 * @param {{ from: string, to: string }} opts
 * @returns {Promise<void>}
 * @throws {Error} with code `EEXIST` when `to` exists
 */
export const copyIntoStore = async ({ from, to }) => {
  await mkdir(dirname(to), { recursive: true });
  try {
    await link(from, to);
    return;
  } catch (err) {
    if (!["EXDEV", "EPERM", "ENOTSUP"].includes(codeOf(err) ?? "")) {
      throw err;
    }
  }

  const temp = join(dirname(to), `.${basename(to)}.${randomBytes(4).toString("hex")}.tmp`);
  try {
    await copyFile(from, temp);
    await placeNew({ from: temp, to });
  } catch (err) {
    await rm(temp, { force: true });
    throw err;
  }
};

/**
 * `copyIntoStore`, then delete `from`.
 *
 * @param {{ from: string, to: string }} opts
 * @returns {Promise<void>}
 * @throws {Error} with code `EEXIST` when `to` exists; `from` is left in place
 */
export const moveIntoStore = async ({ from, to }) => {
  await copyIntoStore({ from, to });
  await rm(from, { force: true });
};

/** @typedef {(path: string) => Promise<{ bavail: number | bigint, bsize: number | bigint }>} Statfs */
/** @typedef {(path: string) => Promise<{ dev: number | bigint }>} Stat */

/**
 * @param {{ dirs: [string, string], stat?: Stat }} opts `stat` is for tests
 * @returns {Promise<boolean>} whether both directories, which must exist, are on one filesystem
 */
export const sameFilesystem = async ({ dirs, stat: statOf = stat }) => {
  const [a, b] = await Promise.all(dirs.map((dir) => statOf(dir)));

  return a?.dev === b?.dev;
};

/**
 * Check that `dir`, which must exist, has `size` plus `SPACE_MARGIN` bytes free.
 *
 * @param {{ dir: string, size: number, statfs?: Statfs }} opts `statfs` is for tests
 * @returns {Promise<SpaceCheck>}
 */
export const freeSpace = async ({ dir, size, statfs: statfsOf = statfs }) => {
  const need = size + SPACE_MARGIN;
  const { bavail, bsize } = await statfsOf(dir);
  const free = Number(bavail) * Number(bsize);

  return free < need ? { ok: false, dir, free, need } : { ok: true };
};

/**
 * Check that staging, and the store when it's on another filesystem, each have `size` plus
 * `SPACE_MARGIN` bytes free. Both directories must exist.
 *
 * @param {{
 *   stagingDir: string,
 *   storeDir: string,
 *   size: number,
 *   statfs?: Statfs,
 *   stat?: Stat,
 * }} opts `statfs` and `stat` are injectable for tests
 * @returns {Promise<SpaceCheck>}
 */
export const checkSpace = async ({
  stagingDir,
  storeDir,
  size,
  statfs: statfsOf,
  stat: statOf,
}) => {
  const staging = await freeSpace({ dir: stagingDir, size, statfs: statfsOf });
  if (!staging.ok || (await sameFilesystem({ dirs: [stagingDir, storeDir], stat: statOf }))) {
    return staging;
  }

  return freeSpace({ dir: storeDir, size, statfs: statfsOf });
};

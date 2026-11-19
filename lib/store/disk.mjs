// The disk store: files and their JSON records under a local directory.

import { createHash } from "node:crypto";
import { constants, copyFile, mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { StopError, UsageError } from "../errors.mjs";
import { openFile, watched } from "../stall.mjs";
import { checkStructure } from "../zip.mjs";
import { recordPath, storePath } from "./layout.mjs";
import { readRecord, writeRecord } from "./record.mjs";
import { copyIntoStore, freeSpace, sameFilesystem } from "./staging.mjs";
import { STORE_API } from "./store.mjs";

/** @typedef {import("./store.mjs").Probe} Probe */
/** @typedef {import("./store.mjs").Store} Store */

/**
 * Look at a file and its record. Never writes.
 *
 * @param {{ root: string, source: string, path: string }} opts `root` is the store dir, `path` the
 *   listing path
 * @returns {Promise<Probe>}
 * @throws {StopError} when the store path can't be read or isn't a regular file, so a run never
 *   spends quota on a file it can't store
 */
export const probe = async ({ root, source, path }) => {
  const file = join(root, storePath({ source, path }));
  const info = await stat(file).catch((/** @type {NodeJS.ErrnoException} */ err) => {
    if (err.code === "ENOENT") {
      return null;
    }

    throw new StopError(`${file}: can't read it (${err.code ?? err.message}); stopped the run`);
  });

  if (!info) {
    return { present: false, size: null, record: null, recordError: null, structure: null };
  }
  if (!info.isFile()) {
    throw new StopError(`${file}: not a regular file; move it aside, then run again`);
  }

  const read = await readRecord({ path: join(root, recordPath(storePath({ source, path }))) });
  const structure = await checkStructure({ path: file });

  // A copied or misplaced sidecar describes some other file, so it's broken here.
  if (read.record && read.record.path !== path) {
    const recordError = `record is for ${read.record.path}`;

    return { present: true, size: info.size, record: null, recordError, structure };
  }

  return {
    present: true,
    size: info.size,
    record: read.record,
    recordError: read.error,
    structure,
  };
};

/**
 * Hash a whole file. Like the zip check, `signal` can end it, and with `stallMs` it gives up when
 * it reads nothing for that long, settling at once either way (see `watched`).
 *
 * @param {{
 *   path: string,
 *   signal?: AbortSignal,
 *   stallMs?: number,
 *   openStream?: import("../stall.mjs").OpenStream,
 * }} opts `openStream` is for tests
 * @returns {Promise<string>} the file's sha256, as lowercase hex
 * @throws {import("../stall.mjs").StallError} when `stallMs` passes with nothing read
 */
export const hashFile = ({ path, signal, stallMs, openStream = openFile }) =>
  watched({
    signal,
    stallMs,
    what: "hashing",
    work: async ({ touch, track }) => {
      const hash = createHash("sha256");
      const source = openStream({ path });
      track(source);
      for await (const chunk of source) {
        touch();
        hash.update(chunk);
      }

      return hash.digest("hex");
    },
  });

export const apiVersion = STORE_API;

export const schemes = ["file"];

/**
 * @param {string} location a path, or a `file:` URL
 * @returns {string} the store directory
 * @throws {UsageError} for a `file:` URL that isn't a local path
 */
const rootOf = (location) => {
  if (!/^file:/i.test(location)) {
    return location;
  }

  try {
    return fileURLToPath(location);
  } catch (err) {
    throw new UsageError(
      `--store: invalid file URL ${location} (${/** @type {Error} */ (err).message})`,
    );
  }
};

/**
 * Open a disk store. Directories are made on the first write, not here.
 *
 * @param {{
 *   location: string,
 *   env?: Record<string, string | undefined>,
 *   statfs?: import("./staging.mjs").Statfs,
 *   stat?: import("./staging.mjs").Stat,
 * }} opts `statfs` and `stat` are for tests
 * @returns {Store}
 * @throws {UsageError} for a bad `file:` URL
 */
export const create = ({ location, statfs, stat: statOf }) => {
  const root = rootOf(location);
  /** @param {string} rel */
  const local = (rel) => join(root, rel);

  return {
    kind: "disk",
    location: root,
    probe: ({ source, path }) => probe({ root, source, path }),
    get: async ({ rel, to, signal }) => {
      signal?.throwIfAborted();
      await mkdir(dirname(to), { recursive: true });
      await copyFile(local(rel), to, constants.COPYFILE_EXCL);
    },
    put: async ({ rel, from, record }) => {
      await copyIntoStore({ from, to: local(rel) });
      await writeRecord({ path: local(recordPath(rel)), record });
    },
    local,
    adopt: ({ rel, record }) => writeRecord({ path: local(recordPath(rel)), record }),
    prepare: async ({ size, stagingDir }) => {
      await mkdir(root, { recursive: true });
      if (await sameFilesystem({ dirs: [stagingDir, root], stat: statOf })) {
        return { ok: true };
      }

      return freeSpace({ dir: root, size, statfs });
    },
  };
};

import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { join } from "node:path";

import { StopError } from "../errors.mjs";
import { openFile, watched } from "../stall.mjs";
import { checkStructure } from "../zip.mjs";
import { recordPath, storePath } from "./layout.mjs";
import { readRecord } from "./record.mjs";

/**
 * Facts about one file in the store dir. Judging them is someone else's job.
 *
 * @typedef {object} Probe
 * @property {boolean} present a regular file at the store path
 * @property {number | null} size bytes, when present
 * @property {import("./record.mjs").FileRecord | null} record
 * @property {string | null} recordError set when a record file exists but is invalid
 * @property {import("../zip.mjs").ZipCheck | null} structure `checkStructure`'s result when present
 */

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

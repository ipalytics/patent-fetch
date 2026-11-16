import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";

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
 */
export const probe = async ({ root, source, path }) => {
  const file = join(root, storePath({ source, path }));
  const info = await stat(file).catch(() => null);
  const present = info?.isFile() === true;

  if (!present) {
    return { present: false, size: null, record: null, recordError: null, structure: null };
  }

  const read = await readRecord({ path: join(root, recordPath(storePath({ source, path }))) });
  const structure = await checkStructure({ path: file });

  // A copied or misplaced sidecar describes some other file, so it's broken here.
  if (read.record && read.record.path !== path) {
    const recordError = `record is for ${read.record.path}`;

    return { present, size: info.size, record: null, recordError, structure };
  }

  return { present, size: info.size, record: read.record, recordError: read.error, structure };
};

/**
 * @param {string} path
 * @returns {Promise<string>} the file's sha256, as lowercase hex
 */
export const hashFile = async (path) => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
  }

  return hash.digest("hex");
};

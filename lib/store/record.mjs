import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { isTimestamp } from "../dates.mjs";

/**
 * The sidecar beside a held file. Keys are lowercase with no `-` or `_`, so they survive S3 user
 * metadata.
 *
 * @typedef {object} FileRecord
 * @property {1} v
 * @property {string} path the listing path, original case
 * @property {number} filesize the listing's `fileSize`
 * @property {string} sha256 64 lowercase hex
 * @property {string} lastmodified the listing's `fileLastModifiedDateTime`, verbatim
 * @property {string} verifiedat
 * @property {"api" | "manual"} arrived
 */

const KEYS = ["v", "path", "filesize", "sha256", "lastmodified", "verifiedat", "arrived"];
const SHA256_RE = /^[0-9a-f]{64}$/;

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** @param {unknown} value */
const isText = (value) => typeof value === "string" && value.length > 0;

/**
 * @param {unknown} value
 * @returns {string | null} what's wrong, or `null` for a valid record
 */
export const recordProblem = (value) => {
  if (!isObject(value)) {
    return "not a JSON object";
  }

  const unknown = Object.keys(value).find((key) => !KEYS.includes(key));
  const missing = KEYS.find((key) => value[key] === undefined);

  if (unknown !== undefined) {
    return `unknown key ${JSON.stringify(unknown)}`;
  }
  if (missing !== undefined) {
    return `missing ${JSON.stringify(missing)}`;
  }
  if (value.v !== 1) {
    return `unknown version ${JSON.stringify(value.v)}`;
  }
  if (!isText(value.path)) {
    return '"path" must be a non-empty string';
  }
  if (!Number.isSafeInteger(value.filesize) || /** @type {number} */ (value.filesize) < 0) {
    return '"filesize" must be a non-negative integer';
  }
  if (typeof value.sha256 !== "string" || !SHA256_RE.test(value.sha256)) {
    return '"sha256" must be 64 lowercase hex characters';
  }
  if (!isText(value.lastmodified)) {
    return '"lastmodified" must be a non-empty string';
  }
  if (!isTimestamp(value.verifiedat)) {
    return '"verifiedat" must be a UTC YYYY-MM-DDTHH:mm:ss.sssZ time';
  }
  if (value.arrived !== "api" && value.arrived !== "manual") {
    return '"arrived" must be "api" or "manual"';
  }

  return null;
};

/**
 * @param {{ path: string }} opts
 * @returns {Promise<{ record: FileRecord | null, error: string | null }>} a missing file is no
 *   record and no error
 */
export const readRecord = async ({ path }) => {
  let text;

  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    const code = /** @type {NodeJS.ErrnoException} */ (err).code;

    if (code === "ENOENT") {
      return { record: null, error: null };
    }

    return { record: null, error: `unreadable: ${code ?? "unknown"}` };
  }

  /** @type {unknown} */
  let value;

  try {
    value = JSON.parse(text);
  } catch {
    return { record: null, error: "invalid JSON" };
  }

  const problem = recordProblem(value);

  if (problem !== null) {
    return { record: null, error: problem };
  }

  return { record: /** @type {FileRecord} */ (value), error: null };
};

/**
 * Write to a temp name and rename, so a crash never leaves half a record.
 *
 * @param {{ path: string, record: FileRecord }} opts
 * @throws {Error} when the record is invalid
 */
export const writeRecord = async ({ path, record }) => {
  const problem = recordProblem(record);

  if (problem !== null) {
    throw new Error(`invalid file record: ${problem}`);
  }

  const { v, path: listed, filesize, sha256, lastmodified, verifiedat, arrived } = record;
  const text = `${JSON.stringify({ v, path: listed, filesize, sha256, lastmodified, verifiedat, arrived }, null, 2)}\n`;
  const temp = `${path}.${randomBytes(6).toString("hex")}.tmp`;

  await mkdir(dirname(path), { recursive: true });
  await writeFile(temp, text);
  await rename(temp, path);
};

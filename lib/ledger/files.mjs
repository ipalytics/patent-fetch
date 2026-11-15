// A ledger directory holds one append-only `attempts.<host>.jsonl` per host. A host appends only to
// its own file; reads take the union of every file.

import { mkdir, open, readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { StopError } from "../errors.mjs";
import { isHostName } from "./host.mjs";
import { assertNoKey, recordProblem } from "./records.mjs";

/** @typedef {import("./records.mjs").LedgerRecord} LedgerRecord */

/**
 * A record and where it was read.
 *
 * @typedef {object} Entry
 * @property {LedgerRecord} record
 * @property {string} host the name part of its file name
 * @property {number} line 1-based
 */

/**
 * @typedef {object} HostFile
 * @property {string} host the name part of the file name
 * @property {string} name the file name
 * @property {string | null} lastAt the time of the file's last record, or `null` when it has none
 */

const ATTEMPTS_RE = /^attempts\.(.+)\.jsonl$/;
const NEWLINE = 0x0a;

/**
 * @param {string} host
 * @returns {string} the file name for `host`
 */
export const attemptsFile = (host) => `attempts.${host}.jsonl`;

/**
 * @param {Entry} a
 * @param {Entry} b
 * @returns {number} union order: `at`, then host name, then line
 */
const byUnionOrder = (a, b) =>
  a.record.at < b.record.at
    ? -1
    : a.record.at > b.record.at
      ? 1
      : a.host < b.host
        ? -1
        : a.host > b.host
          ? 1
          : a.line - b.line;

/**
 * Parse one file's text. A final fragment with no newline is a write that didn't finish, so it's
 * ignored with a warning. Any other bad line stops the command.
 *
 * @param {{ text: string, path: string, warn: (message: string) => void }} opts
 * @returns {{ record: LedgerRecord, line: number }[]}
 * @throws {StopError} naming the file and line of a bad line
 */
const parseFile = ({ text, path, warn }) => {
  const lines = text.split("\n");
  const fragment = lines.pop();
  if (fragment) {
    warn(`${path}: ignoring a torn final line (${Buffer.byteLength(fragment)} bytes, no newline)`);
  }

  return lines.map((raw, i) => {
    let value;
    try {
      value = JSON.parse(raw);
    } catch {
      value = undefined;
    }

    const problem = value === undefined ? "not valid JSON" : recordProblem(value);
    if (problem) {
      throw new StopError(`${path}:${i + 1}: invalid ledger record: ${problem}`);
    }

    return { record: /** @type {LedgerRecord} */ (value), line: i + 1 };
  });
};

/**
 * Read every `attempts.*.jsonl` in a ledger directory and take the union: a record whose
 * `(id, type)` is in two files counts once, and entries are in union order.
 *
 * @param {{ dir: string, warn: (message: string) => void }} opts
 * @returns {Promise<{ entries: Entry[], hosts: HostFile[] } | null>} `null` when `dir` is missing
 * @throws {StopError} for a bad line in any file
 */
export const readLedger = async ({ dir, warn }) => {
  let names;
  try {
    names = await readdir(dir);
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT") {
      return null;
    }
    throw err;
  }

  /** @type {Entry[]} */
  const all = [];
  /** @type {HostFile[]} */
  const hosts = [];
  for (const name of names.toSorted()) {
    const host = ATTEMPTS_RE.exec(name)?.[1];
    if (host === undefined) {
      continue;
    }
    if (!isHostName(host)) {
      warn(`${join(dir, name)}: reading a file whose name isn't attempts.<host>.jsonl`);
    }

    const path = join(dir, name);
    const parsed = parseFile({ text: await readFile(path, "utf8"), path, warn });
    all.push(...parsed.map(({ record, line }) => ({ record, host, line })));
    hosts.push({ host, name, lastAt: parsed.at(-1)?.record.at ?? null });
  }

  const seen = new Set();
  const entries = all.toSorted(byUnionOrder).filter(({ record }) => {
    const key = `${record.type} ${record.id}`;
    const fresh = !seen.has(key);
    seen.add(key);

    return fresh;
  });

  return { entries, hosts };
};

/**
 * @param {{ line: string, path: string }} opts
 * @returns {string} the line's `at`
 * @throws {StopError} when the line isn't a valid record
 */
const lastTime = ({ line, path }) => {
  const [parsed] = parseFile({ text: `${line}\n`, path, warn: () => {} });

  return parsed?.record.at ?? "";
};

/**
 * Append one record to this host's file and flush it to disk. `at` is the later of `now` and the
 * file's last `at`, so times never go backward in a file. A torn final fragment is truncated
 * first, so the new record never lands on it.
 *
 * @template {LedgerRecord} R
 * @param {{
 *   path: string,
 *   now: string,
 *   build: (at: string) => R,
 *   key?: string,
 *   keyEnv: string,
 *   warn: (message: string) => void,
 * }} opts `build` makes the record for a given `at`; `key` is the API key's value, when set
 * @returns {Promise<R>} the record written
 * @throws {Error} when the record is invalid or holds the key, before anything is written
 */
export const appendRecord = async ({ path, now, build, key, keyEnv, warn }) => {
  const fh = await open(path, "r+");
  try {
    const bytes = await fh.readFile();
    const end = bytes.lastIndexOf(NEWLINE) + 1;
    const lastLine = bytes.subarray(0, end).toString("utf8").trimEnd().split("\n").at(-1);
    const lastAt = lastLine ? lastTime({ line: lastLine, path }) : "";
    const record = build(lastAt > now ? lastAt : now);
    const line = `${JSON.stringify(record)}\n`;
    const problem = recordProblem(record);

    if (problem) {
      throw new Error(`ledger: refused to write an invalid record: ${problem}`);
    }
    assertNoKey({ line, key, keyEnv });

    if (end < bytes.length) {
      warn(`${path}: removing a torn final line (${bytes.length - end} bytes, no newline)`);
      await fh.truncate(end);
    }
    await fh.write(line, end);
    await fh.sync();

    return record;
  } finally {
    await fh.close();
  }
};

/**
 * Create an empty host file, and its directory if needed.
 *
 * @param {string} path
 * @returns {Promise<boolean>} false when the file already exists
 */
export const createHostFile = async (path) => {
  await mkdir(dirname(path), { recursive: true });
  try {
    await (await open(path, "wx")).close();
    return true;
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "EEXIST") {
      return false;
    }
    throw err;
  }
};

/**
 * @param {string} dir a ledger directory
 * @returns {Promise<string[]>} the host names that have an `attempts.<host>.jsonl` there, sorted
 */
export const listHosts = async (dir) => {
  let names;
  try {
    names = await readdir(dir);
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT") {
      return [];
    }
    throw err;
  }

  return names
    .flatMap((name) => ATTEMPTS_RE.exec(name)?.[1] ?? [])
    .filter(isHostName)
    .toSorted();
};

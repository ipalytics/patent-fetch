// Shared test helpers. Not a test file, so `node --test` doesn't run it on its own.

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export const BIN = join(import.meta.dirname, "../bin/patent-fetch.mjs");

/**
 * Run the CLI with extra environment variables, and capture its result without throwing on a
 * nonzero exit. The environment otherwise holds only `PATH`, so no API key is ever set.
 *
 * @param {Record<string, string>} env
 * @param {...string} args
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
export const cliWith = async (env, ...args) => {
  try {
    const { stdout, stderr } = await run(process.execPath, [BIN, ...args], {
      env: { PATH: process.env.PATH, ...env },
      maxBuffer: 16 * 1024 * 1024,
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    const { code, stdout, stderr } =
      /** @type {{ code: number, stdout: string, stderr: string }} */ (err);
    return { code, stdout, stderr };
  }
};

/** @returns {Promise<string>} a new empty directory */
export const tempDir = () => mkdtemp(join(tmpdir(), "patent-fetch-test-"));

/**
 * A clock for tests, set by assigning `at`.
 *
 * @param {string} at timestamp
 */
export const clock = (at) => {
  const c = { at, now: () => c.at };
  return c;
};

/**
 * Write a file, creating its directory.
 *
 * @param {{ path: string, text: string }} opts
 */
export const put = async ({ path, text }) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
};

/**
 * One JSONL line per record.
 *
 * @param {object[]} records
 * @returns {string}
 */
export const jsonl = (records) => records.map((r) => `${JSON.stringify(r)}\n`).join("");

/**
 * A `reserve` record.
 *
 * @param {{ id: string, at: string, file?: string, path?: string, host?: string }} opts
 */
export const reserveRec = ({
  id,
  at,
  file = "PTGRXML/ipg240102.zip",
  path = "PTGRXML/2024/ipg240102.zip",
  host = "a",
}) => ({ v: 1, type: "reserve", id, at, file, path, runId: "r", host, pid: 1 });

/**
 * An `outcome` record.
 *
 * @param {{ id: string, at: string, result?: string, sent?: boolean }} opts
 */
export const outcomeRec = ({ id, at, result = "ok", sent = true }) => ({
  v: 1,
  type: "outcome",
  id,
  at,
  sent,
  result,
});

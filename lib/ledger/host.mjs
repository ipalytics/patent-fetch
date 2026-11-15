// This machine's host name names its ledger file, `attempts.<host>.jsonl`. It's chosen at
// `ledger init` and saved outside any ledger directory, since that may be a git repo that a clone
// would hand to a second machine.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { StopError, UsageError } from "../errors.mjs";

const HOST_RE = /^[a-z0-9-]{1,63}$/;

/** @typedef {Record<string, string | undefined>} Env */

/**
 * @param {string} name
 * @returns {boolean} true for lowercase letters, digits, and hyphens, up to 63 characters
 */
export const isHostName = (name) => HOST_RE.test(name);

/**
 * @param {{ name: string, flag?: string }} opts
 * @returns {string} `name`
 * @throws {UsageError} naming `flag` when `name` isn't valid
 */
export const checkHostName = ({ name, flag = "--host" }) => {
  if (!isHostName(name)) {
    throw new UsageError(
      `${flag}: invalid host name "${name}" (use lowercase letters, digits, and hyphens, up to 63)`,
    );
  }

  return name;
};

/**
 * @param {Env} env
 * @returns {string} where the host name is saved: `patent-fetch/host` under `$XDG_STATE_HOME`, or
 *   `~/.local/state`
 */
export const hostFile = (env) =>
  join(
    env.XDG_STATE_HOME || join(env.HOME || homedir(), ".local", "state"),
    "patent-fetch",
    "host",
  );

/**
 * @param {Env} env
 * @returns {Promise<string | null>} the saved host name, or `null` when there's none
 */
export const loadHost = async (env) => {
  const path = hostFile(env);
  try {
    const name = (await readFile(path, "utf8")).trim();
    return checkHostName({ name, flag: path });
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT") {
      return null;
    }
    throw err;
  }
};

/**
 * @param {{ name: string, env: Env }} opts
 * @returns {Promise<string>} the path written
 */
export const saveHost = async ({ name, env }) => {
  const path = hostFile(env);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${checkHostName({ name })}\n`);

  return path;
};

/**
 * The host name for a run: `--host`, else `PATENT_FETCH_HOST`, else the saved name.
 *
 * @param {{ host?: string, env: Env }} opts `host` is the `--host` flag
 * @returns {Promise<string | null>} `null` when there's none
 * @throws {UsageError} for an invalid override
 */
export const findHost = async ({ host, env }) => {
  if (host !== undefined) {
    return checkHostName({ name: host });
  }
  if (env.PATENT_FETCH_HOST) {
    return checkHostName({ name: env.PATENT_FETCH_HOST, flag: "PATENT_FETCH_HOST" });
  }

  return loadHost(env);
};

/**
 * Like `findHost`, but a missing name stops the command.
 *
 * @param {{ host?: string, env: Env }} opts
 * @returns {Promise<string>}
 * @throws {StopError} when there's no host name
 */
export const resolveHost = async ({ host, env }) => {
  const name = await findHost({ host, env });

  if (!name) {
    throw new StopError(
      "no host name for this machine; run `patent-fetch ledger init`, or pass --host",
    );
  }

  return name;
};

/**
 * A host name made from a machine hostname: its first label, lowercased, with other characters
 * turned into hyphens.
 *
 * @param {string} hostname such as `Ryans-MacBook-Pro.local`
 * @returns {string} such as `ryans-macbook-pro`
 */
export const sanitizeHostName = (hostname) =>
  (hostname.split(".")[0] ?? "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]+/g, "-")
    .replaceAll(/-{2,}/g, "-")
    .replaceAll(/^-|-$/g, "")
    .slice(0, 63)
    .replace(/-$/, "") || "host";

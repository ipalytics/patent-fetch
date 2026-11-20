import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";

import { UsageError } from "./errors.mjs";

/** Where this machine keeps state, such as the saved host name. A project file can't move it. */
const MACHINE_KEYS = new Set(["HOME", "XDG_STATE_HOME"]);

/**
 * Read a `.env` file and fill in the variables `env` doesn't set. A non-empty `env` value wins, as
 * with Node's `--env-file`; an empty one counts as unset, as it does everywhere else. The file
 * can't set `HOME` or `XDG_STATE_HOME`. Errors never include a value from the file.
 *
 * @param {{ path: string, env: Record<string, string | undefined> }} opts
 * @returns {Promise<Record<string, string | undefined>>} a new object; `env` is left unchanged
 * @throws {UsageError} starting `--env:` for an unreadable file
 */
export const loadEnv = async ({ path, env }) => {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    const code = err instanceof Error && "code" in err ? ` (${String(err.code)})` : "";
    throw new UsageError(`--env: can't read ${path}${code}`);
  }

  const fromFile = Object.entries(parseEnv(text)).filter(
    ([key, value]) => !MACHINE_KEYS.has(key) && !env[key] && value !== undefined,
  );

  return { ...env, ...Object.fromEntries(fromFile) };
};

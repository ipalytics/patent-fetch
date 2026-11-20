import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";

import { UsageError } from "./errors.mjs";

/**
 * Read a `.env` file and fill in the variables `env` doesn't set. `env` wins, as with Node's
 * `--env-file`. Errors never include a value from the file.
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

  return { ...parseEnv(text), ...env };
};

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";

import { loadEnv } from "../lib/env-file.mjs";
import { tempDir } from "./helpers.mjs";

/**
 * @param {string} text
 * @returns {Promise<string>} the path of a new file holding `text`
 */
const envFile = async (text) => {
  const path = join(await tempDir(), ".env");
  await writeFile(path, text);
  return path;
};

describe("loadEnv", () => {
  test("fills in an unset variable and keeps a set one, leaving env unchanged", async () => {
    const path = await envFile("PATENT_FETCH_STORE_DIR=/a\nPATENT_FETCH_HOST=file-host\n");
    const env = { PATENT_FETCH_HOST: "process-host" };

    const merged = await loadEnv({ path, env });

    assert.deepEqual(merged, {
      PATENT_FETCH_STORE_DIR: "/a",
      PATENT_FETCH_HOST: "process-host",
    });
    assert.deepEqual(env, { PATENT_FETCH_HOST: "process-host" });
    assert.notEqual(merged, env);
  });

  test("an empty process value counts as unset, so the file fills it in", async () => {
    const path = await envFile("USPTO_API_KEY=from-file\nPATENT_FETCH_STORE_DIR=/a\n");

    const merged = await loadEnv({ path, env: { USPTO_API_KEY: "", PATENT_FETCH_STORE_DIR: "" } });

    assert.deepEqual(merged, { USPTO_API_KEY: "from-file", PATENT_FETCH_STORE_DIR: "/a" });
  });

  test("the file can't set HOME or XDG_STATE_HOME", async () => {
    const path = await envFile(
      "HOME=/file-home\nXDG_STATE_HOME=/file-state\nPATENT_FETCH_HOST=h\n",
    );

    const set = await loadEnv({ path, env: { HOME: "/home" } });
    const unset = await loadEnv({ path, env: {} });

    assert.deepEqual(set, { HOME: "/home", PATENT_FETCH_HOST: "h" });
    assert.deepEqual(unset, { PATENT_FETCH_HOST: "h" });
  });

  test("a missing file is a usage error starting --env:", async () => {
    const path = join(await tempDir(), "nope.env");

    await assert.rejects(loadEnv({ path, env: {} }), {
      name: "UsageError",
      message: `--env: can't read ${path} (ENOENT)`,
    });
  });
});

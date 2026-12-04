import { realpath } from "node:fs/promises";

/**
 * Whether the module with this `import.meta` is the script Node started with. Uses
 * `import.meta.main` where Node has it (22.18+), else compares real paths, so the symlinks npm
 * installs for a package's bins still match.
 *
 * @param {ImportMeta} meta
 * @returns {Promise<boolean>}
 */
export const isMain = async (meta) => {
  if (typeof meta.main === "boolean") {
    return meta.main;
  }

  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }

  try {
    const [script, self] = await Promise.all([realpath(entry), realpath(meta.filename)]);

    return script === self;
  } catch {
    return false;
  }
};

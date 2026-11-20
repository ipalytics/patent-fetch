// The built-in stores, chosen by the scheme of a store location. A location with no scheme is a
// disk path.

import { UsageError } from "../errors.mjs";
import { STORE_API } from "./store.mjs";

/** @typedef {import("./store.mjs").Store} Store */
/** @typedef {import("./store.mjs").StoreModule} StoreModule */

/** @type {Record<string, () => Promise<StoreModule>>} */
const STORES = {
  file: () => import("./disk.mjs"),
  s3: () => import("./s3.mjs"),
};

/** At least two characters, so a Windows drive letter such as `C:\store` is a path. */
const SCHEME_RE = /^([a-z][a-z0-9+.-]+):/i;

/**
 * @param {string} location
 * @returns {string} the location's scheme, lowercased, or `file` for a path
 */
export const schemeOf = (location) => SCHEME_RE.exec(location)?.[1]?.toLowerCase() ?? "file";

/**
 * Open the store a location names.
 *
 * @param {import("./store.mjs").StoreOptions} opts
 * @returns {Promise<Store>}
 * @throws {UsageError} for an unknown scheme, or a location its store rejects
 */
export const openStore = async ({ location, env, statfs, stat, fetch, now, progress, sleep }) => {
  const scheme = schemeOf(location);
  const load = Object.hasOwn(STORES, scheme) ? STORES[scheme] : undefined;
  if (!load) {
    throw new UsageError(
      `--store: unknown store scheme ${scheme} (known: ${Object.keys(STORES).join(", ")})`,
    );
  }

  const mod = await load();
  if (mod.apiVersion !== STORE_API) {
    throw new Error(`${scheme} store: API version ${mod.apiVersion}, expected ${STORE_API}`);
  }

  return mod.create({ location, env, statfs, stat, fetch, now, progress, sleep });
};

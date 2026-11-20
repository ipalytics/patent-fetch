// A run's stores: an ordered list, at most one of each kind, from flags or the environment.

import { UsageError } from "../errors.mjs";
import { openStore } from "./registry.mjs";

/** @typedef {import("./store.mjs").Store} Store */

/**
 * The store locations a run uses, in read order.
 *
 * @param {{ stores?: string[], storeDir?: string, env: Record<string, string | undefined> }} opts
 *   `stores` is each `--store`, and `storeDir` is `--store-dir`
 * @returns {string[]} at least one
 * @throws {UsageError} for none, both flags, or an empty one
 */
export const storeLocations = ({ stores = [], storeDir, env }) => {
  if (stores.length > 0 && storeDir !== undefined) {
    throw new UsageError("--store: can't be used with --store-dir");
  }
  if (stores.includes("")) {
    throw new UsageError("--store: can't be empty");
  }
  if (storeDir === "") {
    throw new UsageError("--store-dir: can't be empty");
  }
  if (stores.length > 0) {
    return stores;
  }
  if (storeDir !== undefined) {
    return [storeDir];
  }

  // An empty variable counts as unset, since shells and env files leave them behind.
  const listed = env.PATENT_FETCH_STORES;
  if (listed) {
    const locations = listed.split(",").map((s) => s.trim());
    if (locations.includes("")) {
      throw new UsageError("--store: PATENT_FETCH_STORES has an empty entry");
    }

    return locations;
  }

  const dir = env.PATENT_FETCH_STORE_DIR;
  if (!dir) {
    throw new UsageError(
      "--store: required (or --store-dir, or set PATENT_FETCH_STORES or PATENT_FETCH_STORE_DIR)",
    );
  }

  return [dir];
};

/**
 * Open every store a run names, with no I/O, so a bad location or missing credentials stop the run
 * before any request.
 *
 * @param {{
 *   locations: string[],
 *   env: Record<string, string | undefined>,
 *   open?: typeof openStore,
 *   statfs?: import("./staging.mjs").Statfs,
 *   stat?: import("./staging.mjs").Stat,
 *   progress?: import("./store.mjs").StoreOptions["progress"],
 *   sleep?: import("./store.mjs").StoreOptions["sleep"],
 * }} opts `open` is for tests
 * @returns {Promise<Store[]>} in the same order
 * @throws {UsageError} for two stores of one kind, or one its module rejects
 */
export const openStores = async ({
  locations,
  env,
  open = openStore,
  statfs,
  stat,
  progress,
  sleep,
}) => {
  /** @type {Store[]} */
  const opened = [];
  for (const location of locations) {
    const store = await open({ location, env, statfs, stat, progress, sleep });
    const twin = opened.find((s) => s.kind === store.kind);
    if (twin) {
      throw new UsageError(
        `--store: one ${store.kind} store per run; got ${twin.location} and ${store.location}`,
      );
    }

    opened.push(store);
  }

  return opened;
};

/**
 * The staging directory: the flag, else `PATENT_FETCH_STAGING_DIR`, else the first store with a
 * local path's `.staging`.
 *
 * @param {{ stagingDir?: string, stores: Store[], env: Record<string, string | undefined> }} opts
 *   `stagingDir` is `--staging-dir`
 * @returns {string | undefined} none for a run with no flag, variable, or local store
 * @throws {UsageError} for an empty flag
 */
export const stagingDirFor = ({ stagingDir, stores, env }) => {
  if (stagingDir === "") {
    throw new UsageError("--staging-dir: can't be empty");
  }

  return (
    stagingDir ??
    (env.PATENT_FETCH_STAGING_DIR || undefined) ??
    stores.find((s) => s.local)?.local?.(".staging")
  );
};

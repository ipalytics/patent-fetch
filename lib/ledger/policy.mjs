import { UsageError } from "../errors.mjs";
import { uspto } from "./policy/uspto.mjs";

/**
 * A data source's quota rules.
 *
 * @typedef {object} Policy
 * @property {string} source
 * @property {number} cap most counted attempts per file in the count window
 * @property {string} keyEnv environment variable holding the API key, which no record may contain
 * @property {(now: string) => string} windowStart start of the count window, inclusive
 * @property {(at: string) => string} resetAfter when a block from a quota hit at `at` lifts
 * @property {(at: string) => string} resetWeek which reset week `at` falls in
 * @property {(status: number) => boolean} isQuotaHit whether an HTTP status is a quota hit
 * @property {(opts: { file: string, path?: string }) => import("./link.mjs").ManualLink}
 *   manualLink where a person can fetch the file by hand
 */

/** @type {Record<string, Policy>} */
const POLICIES = { uspto };

/**
 * @param {string} source
 * @returns {Policy}
 * @throws {UsageError} for an unknown source
 */
export const policyFor = (source) => {
  const policy = Object.hasOwn(POLICIES, source) ? POLICIES[source] : undefined;

  if (!policy) {
    throw new UsageError(`--source: unknown source "${source}" (known: uspto)`);
  }

  return policy;
};

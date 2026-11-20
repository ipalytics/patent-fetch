// One store-agnostic rule for what a store holds. Stores report facts (`probe`); this decides.

/** @typedef {import("./store.mjs").Probe} Probe */
/** @typedef {import("../zip.mjs").ZipCheck} ZipCheck */
/** @typedef {"size" | "sha256" | "zip" | "zip-method" | "record" | "changed"} BadReason */

/**
 * @typedef {{ state: "held" | "adoptable" | "missing" } | {
 *   state: "bad",
 *   reason: BadReason,
 *   detail: string,
 * }} Judgment
 */

/**
 * The listing facts a judgment compares against.
 *
 * @typedef {object} Expected
 * @property {number} fileSize
 * @property {string} lastModified
 */

/**
 * @param {Probe} probe
 * @returns {boolean} whether judging this file needs its product's listing: it isn't held with a
 *   record, and its record isn't broken
 */
export const needsListing = (probe) => !probe.record && !probe.recordError;

/**
 * Judge one file from its probe.
 *
 * - Held with a record: its size must equal the record's and its structure be intact. With the
 *   listing, the record's size and date must also match it, or it's `changed`.
 * - Held without a record: its size must equal the listing's and it must pass `check`, the full
 *   zip test, to be `adoptable`. `check` is only read once the size matches.
 * - Not held: `missing`, even with an orphan record.
 *
 * @param {{ probe: Probe, listing?: Expected, check?: ZipCheck }} opts `listing` is the file's
 *   listing entry, when this run has its product's listing
 * @returns {Judgment}
 * @throws {Error} for a held file with no record when `listing`, or a needed `check`, is missing
 */
export const judge = ({ probe, listing, check }) => {
  const { present, size, record, recordError, structure } = probe;

  if (!present) {
    return { state: "missing" };
  }
  if (recordError) {
    return { state: "bad", reason: "record", detail: recordError };
  }

  if (record) {
    if (size !== record.filesize) {
      return {
        state: "bad",
        reason: "size",
        detail: `${size} bytes, record says ${record.filesize}`,
      };
    }
    if (structure && !structure.ok) {
      return { state: "bad", reason: structure.reason, detail: structure.detail };
    }
    if (listing && listing.fileSize !== record.filesize) {
      return {
        state: "bad",
        reason: "changed",
        detail: `listing size ${listing.fileSize}, record says ${record.filesize}`,
      };
    }
    if (listing && listing.lastModified !== record.lastmodified) {
      return {
        state: "bad",
        reason: "changed",
        detail: `listing date ${listing.lastModified}, record says ${record.lastmodified}`,
      };
    }

    return { state: "held" };
  }

  if (!listing) {
    throw new Error("judge: a held file with no record needs its listing entry");
  }
  if (size !== listing.fileSize) {
    return {
      state: "bad",
      reason: "size",
      detail: `${size} bytes, listing says ${listing.fileSize}`,
    };
  }
  if (!check) {
    throw new Error("judge: a held file with no record needs its full zip check");
  }
  if (!check.ok) {
    return { state: "bad", reason: check.reason, detail: check.detail };
  }

  return { state: "adoptable" };
};

import { UsageError } from "../errors.mjs";

/** @typedef {{ on: true, dir: string } | { on: false }} LedgerSetting */

/** The one stderr line a download run prints when the ledger is off. */
export const LEDGER_OFF_NOTICE = "ledger off; per-file download quota is not tracked";

/**
 * Whether the ledger is on for a run, and where. There's no default directory.
 *
 * @param {{
 *   ledgerDir?: string,
 *   noLedger?: boolean,
 *   env: Record<string, string | undefined>,
 * }} opts `ledgerDir` is `--ledger-dir`, and `noLedger` is `--no-ledger`
 * @returns {LedgerSetting}
 */
export const ledgerSetting = ({ ledgerDir, noLedger = false, env }) => {
  const dir = ledgerDir || env.PATENT_FETCH_LEDGER_DIR;

  return !noLedger && dir ? { on: true, dir } : { on: false };
};

/**
 * @param {LedgerSetting} setting
 * @returns {string[]} the notices a download run prints for this setting
 */
export const ledgerNotices = (setting) => (setting.on ? [] : [LEDGER_OFF_NOTICE]);

/**
 * The ledger directory a `ledger` subcommand needs.
 *
 * @param {{ ledgerDir?: string, env: Record<string, string | undefined> }} opts
 * @returns {string}
 * @throws {UsageError} when neither `--ledger-dir` nor `PATENT_FETCH_LEDGER_DIR` is set
 */
export const requireLedgerDir = ({ ledgerDir, env }) => {
  const setting = ledgerSetting({ ledgerDir, env });

  if (!setting.on) {
    throw new UsageError("--ledger-dir: required (or set PATENT_FETCH_LEDGER_DIR)");
  }

  return setting.dir;
};

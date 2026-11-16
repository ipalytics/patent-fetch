// A run holds this host's lock. With a stop controller, a download aborted by a signal is recorded
// as `aborted`. The download command runs its attempts here.

import { setTimeout as delay } from "node:timers/promises";

import { StopError } from "../errors.mjs";
import { recordOutcome, reserve, warnRecentHosts } from "../ledger.mjs";
import { acquireLock } from "./lock.mjs";

/** @typedef {import("../ledger.mjs").Ledger} Ledger */
/** @typedef {import("../ledger.mjs").Reservation} Reservation */
/** @typedef {import("../stop.mjs").Stop} Stop */
/** @typedef {import("./records.mjs").SentResult} SentResult */

/**
 * Sends one download. It must stop when `signal` aborts, deleting any partial file, and reject.
 *
 * @callback Send
 * @param {{ signal: AbortSignal }} opts
 * @returns {Promise<{ result: SentResult, detail?: Record<string, unknown> }>}
 */

/**
 * @callback Attempt
 * @param {{ file: string, path: string, allowRepeat?: boolean, send: Send }} opts
 * @returns {Promise<Reservation & { result?: SentResult }>} the reservation, with the sent
 *   result when it was sent
 * @throws {StopError} when a signal aborted it, after recording `aborted`
 */

/** @type {(ms: number, signal?: AbortSignal) => Promise<unknown>} */
const defaultSleep = (ms, signal) => delay(ms, undefined, { signal });

/**
 * Run `fn` holding this host's lock, released however `fn` ends, short of the process ending by a
 * signal. With `stop`, a wait for the lock ends on its `stopping`, no attempt starts once it's
 * set, and each send gets its `abort`. A send rejected after `abort` is recorded as `aborted`,
 * and the attempt throws a `StopError`.
 *
 * @template T
 * @param {{
 *   ledger: Ledger,
 *   stop?: Stop,
 *   onBusy?: "stop" | "wait",
 *   waitMaxMs?: number,
 *   sleep?: (ms: number, signal?: AbortSignal) => Promise<unknown>,
 *   fn: (run: { attempt: Attempt }) => Promise<T>,
 * }} opts
 * @returns {Promise<T>}
 */
export const withRun = async ({ ledger, stop, onBusy, waitMaxMs, sleep = defaultSleep, fn }) => {
  const release = await acquireLock({
    dir: ledger.dir,
    host: ledger.host,
    runId: ledger.runId,
    warn: ledger.warn,
    onBusy,
    waitMaxMs,
    now: ledger.now,
    sleep: (ms) => sleep(ms, stop?.stopping),
  });
  const abort = stop?.abort ?? new AbortController().signal;

  /** @type {Attempt} */
  const attempt = async ({ file, path, allowRepeat, send }) => {
    stop?.stopping.throwIfAborted();

    const reservation = await reserve({ ledger, file, path, allowRepeat });
    if (reservation.action !== "send") {
      return reservation;
    }

    try {
      const { result, detail } = await send({ signal: abort });
      await recordOutcome({ ledger, id: reservation.id, result, detail });
      return { ...reservation, result };
    } catch (err) {
      if (!abort.aborted) {
        throw err;
      }

      await recordOutcome({ ledger, id: reservation.id, result: "aborted" });
      throw new StopError(`interrupted by ${stop?.caught()}; recorded ${file} as aborted`, {
        cause: err,
      });
    }
  };

  try {
    await warnRecentHosts({ ledger });
    return await fn({ attempt });
  } finally {
    await release();
  }
};

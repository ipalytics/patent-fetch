// A run holds this host's lock and handles SIGINT and SIGTERM, so an interrupted download is
// recorded as `aborted` and the lock is released. The download command runs its attempts here.

import { StopError } from "../errors.mjs";
import { recordOutcome, reserve, warnRecentHosts } from "../ledger.mjs";
import { acquireLock } from "./lock.mjs";

/** @typedef {import("../ledger.mjs").Ledger} Ledger */
/** @typedef {import("../ledger.mjs").Reservation} Reservation */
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
 * @throws {StopError} when a signal interrupted it, after recording `aborted`
 */

const SIGNALS = /** @type {const} */ (["SIGINT", "SIGTERM"]);

/**
 * Run `fn` holding this host's lock. The first SIGINT or SIGTERM aborts the attempt in flight,
 * which is recorded as `aborted`, and `signal`, so `fn` can stop other work such as a listing
 * call. The run then stops with a `StopError` (exit 2), whatever `fn` threw. A second signal
 * removes the handlers and re-raises itself, so the process ends at once and the attempt stays
 * unresolved. The lock is released however `fn` ends, short of that second signal.
 *
 * @template T
 * @param {{
 *   ledger: Ledger,
 *   onBusy?: "stop" | "wait",
 *   waitMaxMs?: number,
 *   sleep?: (ms: number) => Promise<unknown>,
 *   fn: (run: { attempt: Attempt, signal: AbortSignal }) => Promise<T>,
 * }} opts
 * @returns {Promise<T>}
 */
export const withRun = async ({ ledger, onBusy, waitMaxMs, sleep, fn }) => {
  const release = await acquireLock({
    dir: ledger.dir,
    host: ledger.host,
    runId: ledger.runId,
    warn: ledger.warn,
    onBusy,
    waitMaxMs,
    now: ledger.now,
    sleep,
  });

  /** @type {NodeJS.Signals | null} */
  let caught = null;
  /** @type {AbortController | null} */
  let controller = null;
  const run = new AbortController();

  /** @param {NodeJS.Signals} signal */
  const onSignal = (signal) => {
    if (caught) {
      removeHandlers();
      process.kill(process.pid, signal);
      return;
    }

    caught = signal;
    controller?.abort();
    run.abort();
  };
  const removeHandlers = () => {
    for (const signal of SIGNALS) {
      process.off(signal, onSignal);
    }
  };
  for (const signal of SIGNALS) {
    process.on(signal, onSignal);
  }

  const interrupted = () => new StopError(`interrupted by ${caught}; stopped the run`);

  /** @type {Attempt} */
  const attempt = async ({ file, path, allowRepeat, send }) => {
    if (caught) {
      throw interrupted();
    }

    const current = new AbortController();
    controller = current;
    try {
      const reservation = await reserve({ ledger, file, path, allowRepeat });
      if (reservation.action !== "send") {
        return reservation;
      }
      if (caught) {
        current.abort();
      }

      try {
        const { result, detail } = await send({ signal: current.signal });
        await recordOutcome({ ledger, id: reservation.id, result, detail });
        return { ...reservation, result };
      } catch (err) {
        if (!current.signal.aborted) {
          throw err;
        }

        await recordOutcome({ ledger, id: reservation.id, result: "aborted" });
        throw new StopError(`interrupted by ${caught}; recorded ${file} as aborted`, {
          cause: err,
        });
      }
    } finally {
      controller = null;
    }
  };

  try {
    await warnRecentHosts({ ledger });
    const result = await fn({ attempt, signal: run.signal });
    if (caught) {
      throw interrupted();
    }

    return result;
  } catch (err) {
    if (caught && !(err instanceof StopError)) {
      throw new StopError(interrupted().message, { cause: err });
    }

    throw err;
  } finally {
    removeHandlers();
    await release();
  }
};

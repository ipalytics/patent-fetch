// Turns SIGINT and SIGTERM into a download run's stop stages: the first SIGINT lets downloads in
// flight finish and starts nothing new, a second SIGINT or any SIGTERM aborts them, and a signal
// after that ends the process at once.

import { StopError } from "./errors.mjs";

/**
 * Where signals come from, and how one is re-raised. Tests pass a fake.
 *
 * @typedef {object} SignalSource
 * @property {(signal: NodeJS.Signals, handler: (signal: NodeJS.Signals) => void) => void} on
 * @property {(signal: NodeJS.Signals, handler: (signal: NodeJS.Signals) => void) => void} off
 * @property {(signal: NodeJS.Signals) => void} raise
 */

/**
 * @typedef {object} Stop
 * @property {AbortSignal} stopping aborts on the first SIGINT, and with `abort`. Start no new
 *   file, and end listing calls and waits
 * @property {AbortSignal} abort aborts on a second SIGINT or any SIGTERM. Only downloads get it
 * @property {() => NodeJS.Signals | null} caught the signal that last moved the stage
 * @property {<T>(opts: { name: string, fn: () => Promise<T> }) => Promise<T>} track run one
 *   download, named in the messages while it's in flight
 * @property {() => string[]} finished downloads that finished after `stopping`
 * @property {() => void} close remove the handlers
 */

const SIGNALS = /** @type {const} */ (["SIGINT", "SIGTERM"]);

/**
 * A SIGINT this soon after the last counted one is the same keypress. A Ctrl-C goes to the whole
 * foreground process group, and a wrapper in that group that also forwards it delivers one
 * keypress twice. `op run` does: one Ctrl-C reached its child as two SIGINTs 0.4 ms apart. Without
 * this, one press under `op run` would skip the graceful stage.
 */
export const COALESCE_MS = 1000;

/** @type {SignalSource} */
const processSignals = {
  on: (signal, handler) => process.on(signal, handler),
  off: (signal, handler) => process.off(signal, handler),
  raise: (signal) => process.kill(process.pid, signal),
};

/**
 * Install the stop handlers. Call `close` when the run ends.
 *
 * @param {{
 *   warn: (message: string) => void,
 *   source?: SignalSource,
 *   now?: () => number,
 * }} opts `source` and `now` (milliseconds) are for tests
 * @returns {Stop}
 */
export const stopController = ({
  warn,
  source = processSignals,
  now = () => performance.now(),
}) => {
  const stopping = new AbortController();
  const abort = new AbortController();
  /** @type {Set<string>} */
  const inFlight = new Set();
  /** @type {string[]} */
  const finished = [];
  /** @type {NodeJS.Signals | null} */
  let caught = null;
  /** @type {number | null} */
  let lastSigint = null;

  /** @param {NodeJS.Signals} signal */
  const onSignal = (signal) => {
    if (signal === "SIGINT") {
      const at = now();
      if (lastSigint !== null && at - lastSigint <= COALESCE_MS) {
        return;
      }

      lastSigint = at;
    }

    if (abort.signal.aborted) {
      close();
      source.raise(signal);
      return;
    }

    caught = signal;
    if (signal === "SIGINT" && !stopping.signal.aborted) {
      if (inFlight.size > 0) {
        warn(`finishing ${[...inFlight].join(", ")}, then stopping; Ctrl-C again aborts them`);
      }

      stopping.abort();
      return;
    }

    stopping.abort();
    abort.abort();
  };

  const close = () => {
    for (const signal of SIGNALS) {
      source.off(signal, onSignal);
    }
  };

  for (const signal of SIGNALS) {
    source.on(signal, onSignal);
  }

  return {
    stopping: stopping.signal,
    abort: abort.signal,
    caught: () => caught,
    track: async ({ name, fn }) => {
      inFlight.add(name);
      try {
        const result = await fn();
        if (stopping.signal.aborted) {
          finished.push(name);
        }

        return result;
      } finally {
        inFlight.delete(name);
      }
    },
    finished: () => [...finished],
    close,
  };
};

/**
 * Run `fn` with the stop handlers installed. Once a signal arrives, the run ends with a
 * `StopError` (exit 2): `fn`'s own `StopError` when it threw one, else one saying how it stopped.
 *
 * @template T
 * @param {{
 *   warn: (message: string) => void,
 *   source?: SignalSource,
 *   now?: () => number,
 *   fn: (stop: Stop) => Promise<T>,
 * }} opts
 * @returns {Promise<T>}
 */
export const withStop = async ({ warn, source, now, fn }) => {
  const stop = stopController({ warn, source, now });

  /** @param {unknown} [cause] */
  const stopped = (cause) => {
    const signal = stop.caught();
    const done = stop.finished();
    const message = stop.abort.aborted
      ? `interrupted by ${signal}; stopped the run`
      : `stopped by ${signal}${done.length > 0 ? ` after finishing ${done.join(", ")}` : ""}; run again to continue`;

    return new StopError(message, cause === undefined ? {} : { cause });
  };

  try {
    const result = await fn(stop);
    if (stop.stopping.aborted) {
      throw stopped();
    }

    return result;
  } catch (err) {
    if (stop.stopping.aborted && !(err instanceof StopError)) {
      throw stopped(err);
    }

    throw err;
  } finally {
    stop.close();
  }
};

// An idle timer for work that should keep making progress: a download's requests and body, and
// the zip test that follows. The timer stays ref'd while armed: if stuck work holds no other handle,
// it's what keeps the process alive until the stall fires, instead of exiting with nothing done.

/**
 * One idle timer. `touch` restarts it. When it fires, `signal` (joined with the caller's) aborts.
 *
 * @typedef {object} StallWatch
 * @property {AbortSignal} signal
 * @property {number} stallMs
 * @property {() => boolean} stalled
 * @property {() => void} touch
 * @property {() => void} stop
 */

/**
 * @param {{ signal?: AbortSignal, stallMs: number }} opts
 * @returns {StallWatch}
 */
export const stallWatch = ({ signal, stallMs }) => {
  const stall = new AbortController();
  /** @type {NodeJS.Timeout | undefined} */
  let timer;

  return {
    signal: signal ? AbortSignal.any([signal, stall.signal]) : stall.signal,
    stallMs,
    stalled: () => stall.signal.aborted,
    touch: () => {
      clearTimeout(timer);
      timer = setTimeout(() => stall.abort(), stallMs);
    },
    stop: () => clearTimeout(timer),
  };
};

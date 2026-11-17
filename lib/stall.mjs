// Idle timers for work that should keep making progress: a download's requests and body, and the
// reads that follow (the zip test, and the hash of an adopted file). A timer stays ref'd while
// armed: if stuck work holds no other handle, it's what keeps the process alive until the stall
// fires, instead of exiting with nothing done.

import { createReadStream } from "node:fs";

/** @typedef {import("node:stream").Readable} Readable */
/** @typedef {import("node:stream").Duplex} Duplex */

/**
 * Opens a file for reading, or an inclusive byte range of it, like `createReadStream`.
 *
 * @typedef {(opts: { path: string, start?: number, end?: number }) => Readable} OpenStream
 */

/** @type {OpenStream} */
export const openFile = ({ path, start, end }) => createReadStream(path, { start, end });

/** A read that got no data for `stallMs`. It says nothing about the file itself. */
export class StallError extends Error {
  /** @param {{ what: string, stallMs: number }} opts `what` names the read, such as `zip check` */
  constructor({ what, stallMs }) {
    super(`${what} stalled, with no data read for ${stallMs / 1000}s`);
    this.name = "StallError";
    this.what = what;
    this.stallMs = stallMs;
  }
}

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
    // One timer, refreshed per chunk. A cleared timer stays cleared when refreshed.
    touch: () => {
      if (timer) {
        timer.refresh();
      } else {
        timer = setTimeout(() => stall.abort(), stallMs);
      }
    },
    stop: () => clearTimeout(timer),
  };
};

/**
 * What `watched` hands its work: `signal` ends with a stall or the caller's abort, `touch` marks
 * data read, and `track` registers streams to destroy if the work is cut off, returning a function
 * that untracks them once they finish.
 *
 * @typedef {object} Reads
 * @property {AbortSignal | undefined} signal
 * @property {() => void} touch
 * @property {(...streams: (Readable | Duplex)[]) => () => void} track
 */

/**
 * Run `work`, which reads streams, until it settles, `signal` aborts, or with `stallMs` nothing is
 * read for that long. Either way it settles at once, destroying the tracked streams without
 * waiting for them: a stream that stops emitting events can leave `pipeline` pending even after
 * its signal aborts.
 *
 * @template T
 * @param {{
 *   signal?: AbortSignal,
 *   stallMs?: number,
 *   what: string,
 *   work: (reads: Reads) => Promise<T>,
 * }} opts `what` names the read in a `StallError`
 * @returns {Promise<T>}
 * @throws {StallError} when `stallMs` passes with nothing read
 * @throws {Error} the abort reason when `signal` aborts
 */
export const watched = async ({ signal, stallMs, what, work }) => {
  signal?.throwIfAborted();

  const watch = stallMs === undefined ? null : stallWatch({ signal, stallMs });
  const ends = watch?.signal ?? signal;
  /** @type {Set<Readable | Duplex>} */
  const streams = new Set();
  /** @type {Reads} */
  const reads = {
    signal: ends,
    touch: () => watch?.touch(),
    track: (...added) => {
      for (const stream of added) {
        streams.add(stream);
      }

      return () => {
        for (const stream of added) {
          streams.delete(stream);
        }
      };
    },
  };

  reads.touch();
  const run = work(reads);
  if (!ends) {
    return run;
  }

  /** @type {() => void} */
  let unlisten = () => {};
  /** @type {Promise<never>} */
  const ended = new Promise((_, reject) => {
    const onAbort = () => {
      for (const stream of streams) {
        stream.destroy();
      }
      reject(watch?.stalled() ? new StallError({ what, stallMs: watch.stallMs }) : ends.reason);
    };
    ends.addEventListener("abort", onAbort, { once: true });
    unlisten = () => ends.removeEventListener("abort", onAbort);
  });
  // The loser of the race settles later, or never; either way nothing waits on it.
  run.catch(() => {});

  try {
    return await Promise.race([run, ended]);
  } finally {
    unlisten();
    watch?.stop();
  }
};

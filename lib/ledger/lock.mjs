// One runner per host: `ledger.<host>.lock`, created exclusively. A host is the only writer of
// its file, so the lock only has to cover processes on this machine.

import { link, open, readFile, rename, unlink } from "node:fs/promises";
import { hostname as osHostname } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { elapsedMs, nowUtc } from "../dates.mjs";
import { StopError, UsageError } from "../errors.mjs";
import { noProgress } from "../progress.mjs";

/**
 * @typedef {object} Holder
 * @property {number} pid
 * @property {string} hostname the machine's hostname, not the ledger host name
 * @property {string} runId
 * @property {string} startedAt
 */

/** How often `--on-busy wait` checks the lock. */
export const POLL_MS = 5000;

/**
 * @param {{ dir: string, host: string }} opts
 * @returns {string}
 */
export const lockPath = ({ dir, host }) => join(dir, `ledger.${host}.lock`);

/** @param {unknown} err */
const code = (err) => /** @type {NodeJS.ErrnoException} */ (err).code;

/**
 * @param {string} path
 * @returns {Promise<Holder | null>} `null` when the lock is gone
 */
const readHolder = async (path) => {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if (code(err) === "ENOENT") {
      return null;
    }
    throw err;
  }

  try {
    return /** @type {Holder} */ (JSON.parse(text));
  } catch {
    // A lock caught mid-write, or damaged. Treat it as busy rather than guess.
    return { pid: 0, hostname: "unknown", runId: "unknown", startedAt: "unknown" };
  }
};

/**
 * @param {number} pid
 * @returns {boolean} true when no process has this pid
 */
const isDead = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return code(err) === "ESRCH";
  }
};

/**
 * @param {Holder} holder
 * @returns {string}
 */
export const describeHolder = ({ hostname, pid, startedAt, runId }) =>
  `held by ${hostname} pid ${pid} since ${startedAt} (run ${runId})`;

/**
 * Move a stale lock aside so only one starter takes it over. The rename is atomic: a starter that
 * loses gets ENOENT. The winner checks the moved file is the holder it judged stale, and restores
 * it otherwise.
 *
 * @param {{ path: string, stale: Holder, runId: string }} opts
 * @returns {Promise<"taken" | "lost" | "restored">} `lost` when another starter moved it first;
 *   `restored` when the moved lock wasn't the stale one
 */
const takeOver = async ({ path, stale, runId }) => {
  const aside = `${path}.stale.${runId}`;
  try {
    await rename(path, aside);
  } catch (err) {
    if (code(err) === "ENOENT") {
      return "lost";
    }
    throw err;
  }

  const moved = await readHolder(aside);
  if (moved?.runId !== stale.runId || moved.pid !== stale.pid) {
    // A live lock replaced the stale one between our read and the rename. Put it back.
    await link(aside, path).catch(() => {});
    await unlink(aside);
    return "restored";
  }

  await unlink(aside);
  return "taken";
};

/**
 * One try at the lock.
 *
 * @param {{
 *   path: string,
 *   holder: Holder,
 *   hostname: string,
 *   warn: (message: string) => void,
 * }} opts
 * @returns {Promise<Holder | null>} `null` once we hold it, else the busy holder
 */
const tryLock = async ({ path, holder, hostname, warn }) => {
  try {
    const fh = await open(path, "wx");
    try {
      await fh.writeFile(`${JSON.stringify(holder)}\n`);
    } finally {
      await fh.close();
    }
    return null;
  } catch (err) {
    if (code(err) !== "EEXIST") {
      throw err;
    }
  }

  const current = await readHolder(path);
  if (!current) {
    return tryLock({ path, holder, hostname, warn });
  }

  const stale = current.hostname === hostname && current.pid > 0 && isDead(current.pid);
  const takeover = stale ? await takeOver({ path, stale: current, runId: holder.runId }) : null;
  if (takeover === "taken") {
    warn(`took over a stale ledger lock ${describeHolder(current)}`);
  }
  if (takeover === "taken" || takeover === "lost") {
    return tryLock({ path, holder, hostname, warn });
  }

  return (await readHolder(path)) ?? current;
};

/**
 * @param {string} value `--on-busy`
 * @returns {"stop" | "wait"}
 */
export const parseOnBusy = (value) => {
  if (value !== "stop" && value !== "wait") {
    throw new UsageError(`--on-busy: must be stop or wait, got "${value}"`);
  }

  return value;
};

/**
 * Take this host's lock. A lock is stale only when it names this machine's hostname and its pid
 * is gone; a lock naming another hostname is always busy.
 *
 * @param {{
 *   dir: string,
 *   host: string,
 *   runId: string,
 *   warn: (message: string) => void,
 *   onBusy?: "stop" | "wait",
 *   waitMaxMs?: number,
 *   pollMs?: number,
 *   now?: () => string,
 *   sleep?: (ms: number) => Promise<unknown>,
 *   hostname?: string,
 *   progress?: (event: import("../progress.mjs").ProgressEvent) => void,
 * }} opts `now`, `sleep`, and `hostname` are injectable for tests; `progress` gets a
 *   `lock-busy` event before each wait
 * @returns {Promise<() => Promise<void>>} releases the lock, if it's still ours
 * @throws {StopError} naming the holder when the lock stays busy
 */
export const acquireLock = async ({
  dir,
  host,
  runId,
  warn,
  onBusy = "stop",
  waitMaxMs = 30 * 60_000,
  pollMs = POLL_MS,
  now = nowUtc,
  sleep = delay,
  hostname = osHostname(),
  progress = noProgress,
}) => {
  const path = lockPath({ dir, host });
  const startedAt = now();
  const holder = { pid: process.pid, hostname, runId, startedAt };

  for (;;) {
    const busy = await tryLock({ path, holder, hostname, warn });
    if (!busy) {
      return () => releaseLock({ path, runId });
    }

    const waited = elapsedMs({ from: startedAt, to: now() });
    if (onBusy === "stop" || waited >= waitMaxMs) {
      throw new StopError(
        `ledger is busy: ${path} is ${describeHolder(busy)}; if that process is gone, run \`patent-fetch ledger unlock\``,
      );
    }

    progress({ type: "lock-busy", holder: describeHolder(busy), waitedMs: waited, waitMaxMs });
    await sleep(Math.min(pollMs, waitMaxMs - waited));
  }
};

/**
 * @param {{ path: string, runId: string }} opts
 * @returns {Promise<void>}
 */
const releaseLock = async ({ path, runId }) => {
  if ((await readHolder(path))?.runId === runId) {
    await unlink(path).catch((err) => {
      if (code(err) !== "ENOENT") {
        throw err;
      }
    });
  }
};

/**
 * Remove this host's lock by hand.
 *
 * @param {{ dir: string, host: string }} opts
 * @returns {Promise<{ path: string, removed: boolean }>}
 */
export const removeLock = async ({ dir, host }) => {
  const path = lockPath({ dir, host });
  try {
    await unlink(path);
    return { path, removed: true };
  } catch (err) {
    if (code(err) === "ENOENT") {
      return { path, removed: false };
    }
    throw err;
  }
};

// The download run: for each file in range, probe the store, judge it, and adopt, download, or
// flag it. Every quota-spending step is check, then reserve, then send, and any surprise stops.

import { mkdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

import { catalogPath } from "../catalog.mjs";
import { nowUtc, parseDuration } from "../dates.mjs";
import { StopError, UsageError } from "../errors.mjs";
import { blockState, openLedger, recordBlock } from "../ledger.mjs";
import { ledgerNotices, ledgerSetting } from "../ledger/enabled.mjs";
import { resolveHost } from "../ledger/host.mjs";
import { describeLink, manualLink } from "../ledger/link.mjs";
import { acquireLock, parseOnBusy } from "../ledger/lock.mjs";
import { policyFor } from "../ledger/policy.mjs";
import { withRun } from "../ledger/run.mjs";
import { noProgress } from "../progress.mjs";
import { StallError } from "../stall.mjs";
import {
  ListingQuotaError,
  ODP_API_BASE,
  STALL_MS,
  download as fetchFile,
  fetchListing,
  uriProblem,
} from "../odp.mjs";
import { hashFile } from "../store/disk.mjs";
import { judge, needsListing } from "../store/judge.mjs";
import { storePath } from "../store/layout.mjs";
import { openStore } from "../store/registry.mjs";
import { freeSpace, partPath, removePart } from "../store/staging.mjs";
import { stopMessage, withStop } from "../stop.mjs";
import { MANUAL_DOWNLOAD_DOCS_URL } from "../urls.mjs";
import { checkFull } from "../zip.mjs";
import { list } from "./list.mjs";

/** @typedef {import("../ledger.mjs").Ledger} Ledger */
/** @typedef {import("../ledger/run.mjs").Attempt} Attempt */
/** @typedef {import("../odp.mjs").ListingEntry} ListingEntry */
/** @typedef {import("../odp.mjs").Downloaded} Downloaded */
/** @typedef {import("../stop.mjs").Stop} Stop */
/** @typedef {import("../progress.mjs").ProgressEvent} ProgressEvent */
/** @typedef {import("../store/store.mjs").Store} Store */

/**
 * @typedef {"held" | "adopted" | "downloaded" | "missing" | "adoptable" | "bad" | "refused" | "skipped"} FileState
 */

/**
 * One file's result. Field order is the output order.
 *
 * @typedef {object} FileResult
 * @property {string} date
 * @property {string} product
 * @property {string} file
 * @property {string} path the store path, relative to the store
 * @property {FileState} state
 * @property {string} [reason]
 */

/** The environment variable that holds the API key. */
export const KEY_ENV = "USPTO_API_KEY";

/** Refusals that mean the file is at its yearly cap, so the way forward is a manual download. */
const CAPPED = new Set(["quota-cap", "likely-capped"]);

/**
 * The longest `--stall-timeout`. Node fires a timer longer than about 24.8 days after 1 ms, so a
 * bound is needed; a day is far past any useful value.
 */
const MAX_STALL_MS = 24 * 3_600_000;

/** Download requests start at least this far apart. */
export const DOWNLOAD_GAP_MS = 5000;

/** The order states are counted in the summary. */
const STATES = /** @type {const} */ ([
  "downloaded",
  "adopted",
  "held",
  "adoptable",
  "missing",
  "bad",
  "refused",
  "skipped",
]);

const DONE = new Set(["held", "adopted", "downloaded"]);

/**
 * @param {FileState[]} states
 * @returns {string} counts by state, such as `2 downloaded, 50 held, 1 bad`
 */
export const summarize = (states) => {
  const parts = STATES.flatMap((state) => {
    const n = states.filter((s) => s === state).length;
    return n > 0 ? [`${n} ${state}`] : [];
  });

  return parts.length > 0 ? parts.join(", ") : "0 files";
};

/**
 * @param {Downloaded} outcome
 * @returns {string}
 */
const describeOutcome = ({ result, detail }) => {
  const why =
    detail.reason ?? (detail.status === undefined ? detail.error : `HTTP ${detail.status}`);

  return why === undefined ? `"${result}"` : `"${result}" (${why})`;
};

/**
 * @param {{ file: string, detail: Record<string, unknown>, ledgerOn: boolean }} opts a `stalled`
 *   outcome's `detail`
 * @returns {string} the message that stops the run
 */
const describeStall = ({ file, detail, ledgerOn }) => {
  const from = detail.leg === "signed" ? "the signed URL" : "the API";
  const next = ledgerOn
    ? "the attempt counts, so pass --allow-repeat to try it again"
    : "run again to try it again";

  if (detail.stage === "check") {
    const stall = new StallError({ what: "zip check", stallMs: Number(detail.stallMs) });

    return `${file}: ${stall.message}; deleted the partial file and stopped the run; ${next}`;
  }

  return `${file}: download stalled, with no data from ${from} for ${Number(detail.stallMs) / 1000}s after ${detail.bytes} bytes; deleted the partial file and stopped the run; ${next}`;
};

/**
 * The one store location a run uses.
 *
 * @param {{ stores?: string[], storeDir?: string, env: Record<string, string | undefined> }} opts
 * @returns {string}
 * @throws {UsageError} for none, more than one, both flags, or an empty one
 */
const storeLocation = ({ stores = [], storeDir, env }) => {
  if (stores.length > 1) {
    throw new UsageError("--store: give one store; a run takes one for now");
  }
  if (stores.length > 0 && storeDir !== undefined) {
    throw new UsageError("--store: can't be used with --store-dir");
  }
  if (stores[0] === "") {
    throw new UsageError("--store: can't be empty");
  }
  if (storeDir === "") {
    throw new UsageError("--store-dir: can't be empty");
  }

  // An empty variable counts as unset, since shells and env files leave them behind.
  const location = stores[0] ?? storeDir ?? (env.PATENT_FETCH_STORE_DIR || undefined);
  if (!location) {
    throw new UsageError("--store: required (or --store-dir, or set PATENT_FETCH_STORE_DIR)");
  }

  return location;
};

/**
 * Read a saved file for adoption, stopping the run on a stall and leaving the file in place.
 *
 * @template T
 * @param {{ file: string, read: () => Promise<T> }} opts
 * @returns {Promise<T>}
 * @throws {StopError} when the read stalls
 */
const adoptRead = async ({ file, read }) => {
  try {
    return await read();
  } catch (err) {
    if (err instanceof StallError) {
      throw new StopError(
        `${file}: ${err.message}; left the file in place and stopped the run; run again to check it again`,
      );
    }

    throw err;
  }
};

/**
 * Download, adopt, or check every file in range, in catalog order, one at a time.
 *
 * With `check`, nothing is downloaded and no record or staging file is written. Listings are
 * still fetched, and a listing's 429 still appends a `block` when the ledger is on.
 *
 * @param {{
 *   type?: string,
 *   country?: string,
 *   year?: string,
 *   from?: string,
 *   to?: string,
 *   today: string,
 *   stores?: string[],
 *   storeDir?: string,
 *   stagingDir?: string,
 *   source?: string,
 *   check?: boolean,
 *   stallTimeout?: string,
 *   ledgerDir?: string,
 *   noLedger?: boolean,
 *   keyLabel?: string,
 *   host?: string,
 *   allowRepeat?: boolean,
 *   onBusy?: string,
 *   waitMax?: string,
 *   env: Record<string, string | undefined>,
 *   onResult: (result: FileResult) => void,
 *   warn: (message: string) => void,
 *   progress?: (event: ProgressEvent) => void,
 *   apiBase?: string,
 *   sleep?: (ms: number, signal?: AbortSignal) => Promise<unknown>,
 *   clock?: () => number,
 *   now?: () => string,
 *   statfs?: import("../store/staging.mjs").Statfs,
 *   stat?: import("../store/staging.mjs").Stat,
 *   open?: typeof openStore,
 *   signals?: import("../stop.mjs").SignalSource,
 *   checkZip?: typeof checkFull,
 *   hash?: typeof hashFile,
 * }} opts `stores` is each `--store`, `storeDir` is `--store-dir`, and so on for the other flags.
 *   `progress` gets typed events about the run. `apiBase`, `sleep`, `clock` (milliseconds), `now`
 *   (timestamps), `statfs` and `stat` (free space and filesystems, for staging and the store),
 *   `open` (opens the store), `signals`, `checkZip` (the full zip test), and `hash` (an adopted file's sha256) are for tests
 * @returns {Promise<{ complete: boolean }>} `complete` when every file is done: `held`,
 *   `adopted`, or `downloaded`, or only `held` with `check`
 * @throws {UsageError} for a bad flag, or a missing store or API key
 * @throws {StopError} when the run stops
 */
export const download = async ({
  type,
  country,
  year,
  from,
  to,
  today,
  stores,
  storeDir,
  stagingDir: stagingDirFlag,
  source = "uspto",
  check = false,
  stallTimeout,
  ledgerDir,
  noLedger,
  keyLabel = "default",
  host,
  allowRepeat = false,
  onBusy = "stop",
  waitMax = "30m",
  env,
  onResult,
  warn,
  progress = noProgress,
  apiBase = ODP_API_BASE,
  sleep = (ms, signal) => delay(ms, undefined, { signal }),
  clock = () => performance.now(),
  now = nowUtc,
  statfs,
  stat,
  open = openStore,
  signals,
  checkZip = checkFull,
  hash = hashFile,
}) => {
  const store = await open({
    location: storeLocation({ stores, storeDir, env }),
    env,
    statfs,
    stat,
  });
  if (stagingDirFlag === "") {
    throw new UsageError("--staging-dir: can't be empty");
  }
  // A check run stages nothing, so it needs no staging directory.
  const stagingDir = stagingDirFlag ?? store.local?.(".staging");
  if (!check && !stagingDir) {
    throw new UsageError(`--staging-dir: required with a ${store.kind} store`);
  }

  const stallMs =
    stallTimeout === undefined
      ? STALL_MS
      : parseDuration({ value: stallTimeout, flag: "--stall-timeout" });
  if (stallMs <= 0) {
    throw new UsageError("--stall-timeout: must be more than 0");
  }
  if (stallMs > MAX_STALL_MS) {
    throw new UsageError("--stall-timeout: must be 24h or less");
  }

  // The source is a path segment in the store, so it must be a known one even with the ledger off.
  const policy = policyFor(source);
  const { rows, notices } = list({ type, country, year, from, to, today });
  const key = env[KEY_ENV];
  if (!check && !key) {
    throw new UsageError(`${KEY_ENV}: not set; a download run needs the API key`);
  }

  const setting = ledgerSetting({ ledgerDir, noLedger, env });
  const busyMode = parseOnBusy(onBusy);
  const waitMaxMs = parseDuration({ value: waitMax, flag: "--wait-max" });
  const ledger = setting.on
    ? await openLedger({
        ledgerDir: setting.dir,
        source,
        keyLabel,
        host: await resolveHost({ host, env }),
        now,
        warn,
        env,
      })
    : null;

  for (const notice of [...notices, ...(check ? [] : ledgerNotices(setting))]) {
    warn(notice);
  }
  progress({
    type: "run-start",
    files: rows.length,
    from: rows[0]?.date,
    to: rows.at(-1)?.date,
  });

  /** @type {Map<string, Map<string, ListingEntry>>} */
  const listings = new Map();
  /** @type {FileState[]} */
  const states = [];
  /** @type {number | null} */
  let lastStart = null;

  /**
   * Record a listing's 429 as a `block`. A check run holds no lock, so it takes it just for this.
   *
   * @param {{ ledger: Ledger, err: ListingQuotaError, product: string }} opts
   */
  const recordListingBlock = async ({ ledger, err, product }) => {
    const detail = { product, ...err.detail };
    if (!check) {
      await recordBlock({ ledger, call: "listing", detail });
      return;
    }

    /** @type {() => Promise<void>} */
    let release;
    try {
      release = await acquireLock({
        dir: ledger.dir,
        host: ledger.host,
        runId: ledger.runId,
        warn,
        onBusy: busyMode,
        waitMaxMs,
        now: ledger.now,
        sleep,
        progress,
      });
    } catch (lockErr) {
      warn(`couldn't record the HTTP 429 as a block: ${/** @type {Error} */ (lockErr).message}`);
      return;
    }

    try {
      await recordBlock({ ledger, call: "listing", detail });
    } finally {
      await release();
    }
  };

  /**
   * @param {{ product: string, signal?: AbortSignal }} opts
   * @returns {Promise<Map<string, ListingEntry>>}
   */
  const listingFor = async ({ product, signal }) => {
    const cached = listings.get(product);
    if (cached) {
      return cached;
    }
    if (!key) {
      throw new UsageError(`${KEY_ENV}: not set; the ${product} listing needs the API key`);
    }

    if (ledger) {
      const block = await blockState({ ledger });
      if (block.blocked) {
        throw new StopError(
          `the API key is blocked by an HTTP 429 at ${block.at} until ${block.lifts} (or run \`patent-fetch ledger unblock\`); sent no listing call`,
        );
      }
    }

    try {
      const listing = await fetchListing({
        product,
        apiBase,
        key,
        sleep: (ms) => sleep(ms, signal),
        now: clock,
        signal,
        progress,
      });
      listings.set(product, listing);
      return listing;
    } catch (err) {
      if (ledger && err instanceof ListingQuotaError) {
        await recordListingBlock({ ledger, err, product });
      }

      throw err;
    }
  };

  /**
   * @param {{ stop?: Stop, attempt?: Attempt }} opts `stop` unless `check`, and `attempt` when
   *   the ledger is on
   */
  const run = async ({ stop, attempt }) => {
    for (const row of rows) {
      stop?.stopping.throwIfAborted();

      const { date, product, file } = row;
      const path = catalogPath({ product, file });
      if (!path) {
        throw new Error(`${product}/${file} isn't in the catalog`);
      }

      const rel = storePath({ source, path });
      const local = store.local?.(rel);
      // Where a person can save the file by hand for the next run to adopt.
      const saveAt = local ? `; save it at ${local}` : "";
      /**
       * @param {FileState} state
       * @param {string} [reason]
       */
      const emit = (state, reason) => {
        states.push(state);
        onResult({ date, product, file, path: rel, state, ...(reason && { reason }) });
      };

      const facts = await store.probe({ source, path, signal: stop?.stopping });
      if (!needsListing(facts)) {
        const entry = listings.get(product)?.get(file);
        const listed = entry && { fileSize: entry.fileSize, lastModified: entry.lastModified };
        const judgment = judge({ probe: facts, listing: listed });
        if (judgment.state === "bad") {
          warn(`${file}: bad (${judgment.reason}): ${judgment.detail}; left in place`);
          emit("bad", judgment.reason);
        } else {
          emit("held");
        }

        continue;
      }

      const entry = (await listingFor({ product, signal: stop?.stopping })).get(file);
      if (!entry) {
        warn(`${file}: not in the ${product} listing; skipped`);
        emit("skipped", "unlisted");
        continue;
      }

      const listed = { fileSize: entry.fileSize, lastModified: entry.lastModified };
      if (facts.present) {
        // Only a store that can check a file on local disk reports one held with no record.
        if (!local || !store.adopt) {
          throw new Error(
            `${store.kind} store: ${rel} is held with no record, and can't be adopted`,
          );
        }

        /** @type {Awaited<ReturnType<typeof checkFull>> | undefined} */
        let zip;
        if (facts.size === entry.fileSize) {
          progress({ type: "adopt-check", file, size: facts.size });
          zip = await adoptRead({
            file,
            read: () => checkZip({ path: local, signal: stop?.stopping, stallMs }),
          });
        }
        const judgment = judge({ probe: facts, listing: listed, check: zip });
        if (judgment.state === "bad") {
          warn(`${file}: bad (${judgment.reason}): ${judgment.detail}; left in place`);
          emit("bad", judgment.reason);
          continue;
        }
        if (check) {
          emit("adoptable");
          continue;
        }

        const sha256 = await adoptRead({
          file,
          read: () => hash({ path: local, signal: stop?.stopping, stallMs }),
        });
        await store.adopt({
          rel,
          record: {
            v: 1,
            path,
            filesize: entry.fileSize,
            sha256,
            lastmodified: entry.lastModified,
            verifiedat: now(),
            arrived: "manual",
          },
        });
        emit("adopted");
        continue;
      }

      if (check) {
        emit("missing");
        continue;
      }

      const problem = uriProblem({ uri: entry.uri, apiBase, path });
      if (problem) {
        throw new StopError(`${file}: ${problem}; sent nothing`);
      }

      if (!stagingDir) {
        throw new Error("no staging directory; a download run checks for one up front");
      }

      await mkdir(stagingDir, { recursive: true });
      const staged = await freeSpace({ dir: stagingDir, size: entry.fileSize, statfs });
      const space =
        staged.ok && store.prepare
          ? await store.prepare({ size: entry.fileSize, stagingDir })
          : staged;
      if (!space.ok) {
        warn(`${file}: ${space.dir} has ${space.free} bytes free, needs ${space.need}; skipped`);
        emit("skipped", "no-space");
        continue;
      }

      if (lastStart !== null) {
        const wait = lastStart + DOWNLOAD_GAP_MS - clock();
        if (wait > 0) {
          progress({ type: "gap", call: "download", ms: wait });
          await sleep(wait, stop?.stopping);
        }
      }
      // Last chance to honor a first Ctrl-C before this file's download starts.
      stop?.stopping.throwIfAborted();
      lastStart = clock();

      // A download run checked the key up front.
      const apiKey = key ?? "";
      const part = partPath({ stagingDir, file: rel.split("/").at(-1) ?? file });
      /** @type {Downloaded | null} */
      let got = null;
      /** @type {import("../ledger/run.mjs").Send} */
      const send = async ({ signal }) => {
        progress({ type: "download-start", file, size: entry.fileSize });
        const fetched = () =>
          fetchFile({
            uri: entry.uri,
            apiBase,
            key: apiKey,
            partPath: part,
            fileSize: entry.fileSize,
            signal,
            stallMs,
            file,
            progress,
            check: checkZip,
          });
        got = stop ? await stop.track({ name: file, fn: fetched }) : await fetched();
        return { result: got.result, detail: got.detail };
      };

      if (attempt) {
        const reservation = await attempt({ file: `${product}/${file}`, path, allowRepeat, send });
        if (reservation.action !== "send") {
          emit("refused", reservation.reason);
          if (reservation.action === "stop") {
            throw new StopError(reservation.message);
          }

          warn(
            CAPPED.has(reservation.reason)
              ? `${reservation.message}${saveAt}, and the next run adopts it with no download; see ${MANUAL_DOWNLOAD_DOCS_URL}`
              : reservation.message,
          );
          continue;
        }
      } else {
        await send({ signal: stop?.abort ?? new AbortController().signal });
      }

      const outcome = /** @type {Downloaded | null} */ (got);
      if (outcome?.result === "stalled") {
        throw new StopError(describeStall({ file, detail: outcome.detail, ledgerOn: !!attempt }));
      }
      if (!outcome || outcome.result !== "ok" || !outcome.sha256) {
        const how = outcome ? describeOutcome(outcome) : "with no result";
        if (outcome?.result !== "quota-429") {
          throw new StopError(`${file}: download ended ${how}; stopped the run`);
        }

        const lifts = policy.resetAfter(now());
        const link = describeLink(manualLink({ file: `${product}/${file}`, path }));
        throw new StopError(
          `${file}: download ended ${how}; stopped the run. The key is blocked until ${lifts}, and the file may be at its yearly cap: ${link}${saveAt}, and a run after ${lifts} adopts it with no download; see ${MANUAL_DOWNLOAD_DOCS_URL}`,
        );
      }

      const record = /** @type {const} */ ({
        v: 1,
        path,
        filesize: entry.fileSize,
        sha256: outcome.sha256,
        lastmodified: entry.lastModified,
        verifiedat: now(),
        arrived: "api",
      });
      // No signal: the attempt is spent and its outcome recorded, so an abort now would leave a paid
      // download unstored, and the next run would fetch it again.
      try {
        await store.put({ rel, from: part, record });
      } catch (err) {
        if (/** @type {NodeJS.ErrnoException} */ (err).code !== "EEXIST") {
          throw err;
        }

        await removePart(part);
        throw new StopError(
          `${file}: a file appeared at ${local ?? `${store.location} ${rel}`} during the download; left it in place, deleted the download, and stopped the run. The next run checks that file, and adopts or flags it`,
        );
      }
      // Staging is the core's: the store copied the file, so the staged one goes.
      await removePart(part);
      progress({ type: "download-done", file, bytes: entry.fileSize });
      emit("downloaded");
      stop?.stored(file);
    }
  };

  if (check) {
    await run({});
  } else {
    await withStop({
      warn,
      source: signals,
      fn: async (stop) => {
        await (ledger
          ? withRun({
              ledger,
              stop,
              onBusy: busyMode,
              waitMaxMs,
              sleep,
              progress,
              fn: ({ attempt }) => run({ stop, attempt }),
            })
          : run({ stop }));

        // A Ctrl-C during the last file still exits 2, so a `|| break` loop over ranges stops.
        if (stop.stopping.aborted) {
          throw new StopError(stopMessage({ stop, left: false }));
        }
      },
    });
  }

  const done = check ? new Set(["held"]) : DONE;
  return { complete: states.every((s) => done.has(s)) };
};

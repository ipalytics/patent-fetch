/**
 * The download ledger: our own count of download attempts per file, since ODP doesn't report
 * usage. It's optional; a download command uses it only when `ledgerSetting` (in
 * `lib/ledger/enabled.mjs`) says it's on.
 *
 * The contract a download command follows, for each file:
 *
 * 1. `reserve` the attempt. It appends and flushes a `reserve` record, then counts with it
 *    included, and returns `send`, `skip`, or `stop`.
 * 2. On `send`, make the request, then `recordOutcome` with `sent: true` and its result. On `skip`
 *    (`quota-cap`, `likely-capped`), print the message, go on to the next file, and exit 2 at the
 *    end of the run. On `stop` (`key-blocked`, `needs-allow-repeat`), print the message and stop
 *    the run with exit 2.
 * 3. Any HTTP 429 stops the run with exit 2 and sends nothing more, even with the ledger off. With
 *    it on, record a download's 429 as the outcome `quota-429`, or call `recordBlock` for a 429 on
 *    any other call, such as a listing.
 * 4. When the stop controller (`lib/stop.mjs`) aborts, abort the request, delete the partial file,
 *    record `aborted`, release the lock, and exit 2. A download that stalls is recorded `stalled`.
 *    `withRun` and `attempt` in `lib/ledger/run.mjs` do this, and take the lock that allows one
 *    runner per host.
 */

import { randomBytes } from "node:crypto";
import { access } from "node:fs/promises";
import { join } from "node:path";

import { compactTimestamp, elapsedMs, nowUtc } from "./dates.mjs";
import { StopError, UsageError } from "./errors.mjs";
import { appendRecord, attemptsFile, readLedger } from "./ledger/files.mjs";
import { describeLink } from "./ledger/link.mjs";
import { policyFor } from "./ledger/policy.mjs";

/** @typedef {import("./ledger/files.mjs").Entry} Entry */
/** @typedef {import("./ledger/files.mjs").HostFile} HostFile */
/** @typedef {import("./ledger/policy.mjs").Policy} Policy */
/** @typedef {import("./ledger/records.mjs").LedgerRecord} LedgerRecord */
/** @typedef {import("./ledger/records.mjs").ReserveRecord} ReserveRecord */
/** @typedef {import("./ledger/records.mjs").OutcomeRecord} OutcomeRecord */
/** @typedef {import("./ledger/records.mjs").SentResult} SentResult */
/** @typedef {import("./ledger/records.mjs").Refusal} Refusal */
/** @typedef {Record<string, string | undefined>} Env */

/**
 * An open ledger for one source and key label, appending as one host.
 *
 * @typedef {object} Ledger
 * @property {string} dir `<ledger-dir>/<source>/<key-label>`
 * @property {string} host
 * @property {string} path this host's file
 * @property {Policy} policy
 * @property {string} runId a compact UTC time plus 4 random hex digits
 * @property {() => string} now the clock, as timestamps
 * @property {(message: string) => void} warn
 * @property {Env} env where the API key is read from, for the key guard
 * @property {{ seq: number }} counter for record ids
 */

/**
 * Whether the key is blocked by a quota hit, and until when.
 *
 * @typedef {{ blocked: false } | {
 *   blocked: true,
 *   at: string,
 *   lifts: string,
 *   call: string,
 *   file?: string,
 *   path?: string,
 * }} BlockState `call` is `download` for a download's 429, with its `file` and `path`
 */

/**
 * @typedef {{ action: "send", id: string, count: number } | {
 *   action: "skip" | "stop",
 *   id: string,
 *   reason: Refusal,
 *   message: string,
 * }} Reservation `skip` refusals are per file; `stop` refusals end the run
 */

/** A host whose last record is newer than this may be running now. */
export const RECENT_MS = 10 * 60_000;

const LABEL_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

/** Refusals that skip one file; the rest stop the run. */
const SKIP_REFUSALS = new Set(["quota-cap", "likely-capped"]);

/**
 * @param {{ ledgerDir: string, source: string, keyLabel: string }} opts
 * @returns {{ dir: string, policy: Policy }} the ledger's directory, and its source's policy
 * @throws {UsageError} for an unknown source or a key label that isn't a plain name
 */
export const ledgerLocation = ({ ledgerDir, source, keyLabel }) => {
  const policy = policyFor(source);

  if (!LABEL_RE.test(keyLabel)) {
    throw new UsageError(`--key-label: invalid label "${keyLabel}" (use letters, digits, ., _, -)`);
  }

  return { dir: join(ledgerDir, source, keyLabel), policy };
};

/**
 * Open the ledger for appending as `host`. This host's file must exist: a missing file is never
 * read as zero attempts, and only `ledger init` creates it.
 *
 * @param {{
 *   ledgerDir: string,
 *   source?: string,
 *   keyLabel?: string,
 *   host: string,
 *   now?: () => string,
 *   warn: (message: string) => void,
 *   env?: Env,
 * }} opts `ledgerDir` is the resolved `--ledger-dir`; `now` is injectable for tests
 * @returns {Promise<Ledger>}
 * @throws {StopError} when this host's file is missing
 */
export const openLedger = async ({
  ledgerDir,
  source = "uspto",
  keyLabel = "default",
  host,
  now = nowUtc,
  warn,
  env = process.env,
}) => {
  const { dir, policy } = ledgerLocation({ ledgerDir, source, keyLabel });
  const path = join(dir, attemptsFile(host));
  try {
    await access(path);
  } catch {
    throw new StopError(`${path} is missing; run \`patent-fetch ledger init\` to create it`);
  }

  const runId = `${compactTimestamp(now())}-${randomBytes(2).toString("hex")}`;

  return { dir, host, path, policy, runId, now, warn, env, counter: { seq: 0 } };
};

/**
 * @template {LedgerRecord} R
 * @param {{ ledger: Ledger, build: (at: string) => R }} opts
 * @returns {Promise<R>}
 */
const append = ({ ledger, build }) =>
  appendRecord({
    path: ledger.path,
    now: ledger.now(),
    build,
    key: ledger.env[ledger.policy.keyEnv],
    keyEnv: ledger.policy.keyEnv,
    warn: ledger.warn,
  });

/**
 * @param {{ ledger: Ledger, prefix?: string }} opts
 * @returns {string} a new record id: `<runId>.<prefix><seq>`
 */
const nextId = ({ ledger, prefix = "" }) => `${ledger.runId}.${prefix}${++ledger.counter.seq}`;

/**
 * @param {Ledger} ledger
 * @returns {Promise<{ entries: Entry[], hosts: HostFile[] }>}
 */
const read = async (ledger) =>
  (await readLedger({ dir: ledger.dir, warn: ledger.warn })) ?? { entries: [], hosts: [] };

/**
 * Index a union's reservations and outcomes by id. The first copy of each wins.
 *
 * @param {Entry[]} entries
 */
const index = (entries) => {
  /** @type {Map<string, ReserveRecord>} */
  const reserves = new Map();
  /** @type {Map<string, OutcomeRecord>} */
  const outcomes = new Map();
  for (const { record } of entries) {
    if (record.type === "reserve") {
      reserves.set(record.id, record);
    } else if (record.type === "outcome") {
      outcomes.set(record.id, record);
    }
  }

  return { reserves, outcomes };
};

/**
 * The facts every check reads from a union.
 *
 * @typedef {object} View
 * @property {Entry[]} entries
 * @property {Map<string, ReserveRecord>} reserves
 * @property {Map<string, OutcomeRecord>} outcomes
 * @property {Policy} policy
 * @property {string} now
 * @property {string} start the count window's start
 */

/**
 * @param {{ entries: Entry[], policy: Policy, now: string }} opts
 * @returns {View}
 */
export const viewOf = ({ entries, policy, now }) => ({
  entries,
  ...index(entries),
  policy,
  now,
  start: policy.windowStart(now),
});

/**
 * @param {{ view: View, record: ReserveRecord }} opts
 * @returns {boolean} whether a reservation counts: in the window, and not refused
 */
const isCounted = ({ view, record }) =>
  record.at >= view.start && view.outcomes.get(record.id)?.sent !== false;

/**
 * @param {{ view: View, file: string }} opts
 * @returns {ReserveRecord[]} the file's counted reservations, in union order
 */
export const countedFor = ({ view, file }) =>
  view.entries.flatMap(({ record }) =>
    record.type === "reserve" && record.file === file && isCounted({ view, record })
      ? [record]
      : [],
  );

/**
 * @param {View} view
 * @returns {BlockState} blocked while the latest quota hit is later than the latest `unblock`, and
 *   it's before the reset after that hit
 */
export const blockIn = ({ entries, reserves, policy, now }) => {
  const hit = entries.findLastIndex(
    ({ record }) =>
      record.type === "block" || (record.type === "outcome" && record.result === "quota-429"),
  );
  const unblock = entries.findLastIndex(({ record }) => record.type === "unblock");
  const record = entries[hit]?.record;

  if (!record || hit < unblock || now >= policy.resetAfter(record.at)) {
    return { blocked: false };
  }

  const lifts = policy.resetAfter(record.at);
  if (record.type === "block") {
    return { blocked: true, at: record.at, lifts, call: record.call };
  }

  const reserve = reserves.get(record.id);
  return { blocked: true, at: record.at, lifts, call: "download", ...pick(reserve) };
};

/**
 * @param {ReserveRecord | undefined} reserve
 * @returns {{ file?: string, path?: string }}
 */
const pick = (reserve) => (reserve ? { file: reserve.file, path: reserve.path } : {});

/**
 * @param {{ view: View, file: string }} opts
 * @returns {boolean} whether the file had in-window `quota-429`s in two different reset weeks
 */
export const isLikelyCapped = ({ view, file }) => {
  const weeks = new Set();
  for (const outcome of view.outcomes.values()) {
    if (
      outcome.result === "quota-429" &&
      outcome.at >= view.start &&
      view.reserves.get(outcome.id)?.file === file
    ) {
      weeks.add(view.policy.resetWeek(outcome.at));
    }
  }

  return weeks.size >= 2;
};

/**
 * @param {{ view: View, file: string, before: string }} opts `before` is the new reservation's id
 * @returns {ReserveRecord | undefined} the first counted reservation before `before` in union
 *   order whose outcome isn't `ok` or `quota-429`, or that has none
 */
const unsuccessfulBefore = ({ view, file, before }) => {
  const counted = countedFor({ view, file });
  const end = counted.findIndex((r) => r.id === before);

  return counted.slice(0, end).find((r) => {
    const result = view.outcomes.get(r.id)?.result;
    return result !== "ok" && result !== "quota-429";
  });
};

/**
 * @param {{ view: View, block: BlockState & { blocked: true }, file: string }} opts
 * @returns {string}
 */
const blockedMessage = ({ view, block, file }) => {
  const base = `${file}: refused; the API key is blocked by an HTTP 429 at ${block.at} until ${block.lifts} (or run \`patent-fetch ledger unblock\`)`;
  if (!block.file) {
    return base;
  }

  const link = view.policy.manualLink({ file: block.file, path: block.path });
  return `${base}; that 429 may also mean ${block.file} is at its yearly cap: ${describeLink(link)}`;
};

/**
 * Decide on a reservation already in the union, checking in order: `key-blocked`, `quota-cap`,
 * `likely-capped`, `needs-allow-repeat`.
 *
 * @param {{ view: View, reserve: ReserveRecord, allowRepeat: boolean }} opts
 * @returns {{ reason: Refusal, message: string } | null} `null` to send
 */
export const decide = ({ view, reserve, allowRepeat }) => {
  const { file, path, id } = reserve;
  const block = blockIn(view);
  const count = countedFor({ view, file }).length;
  const link = describeLink(view.policy.manualLink({ file, path }));

  if (block.blocked) {
    return { reason: "key-blocked", message: blockedMessage({ view, block, file }) };
  }
  if (count > view.policy.cap) {
    return {
      reason: "quota-cap",
      message: `${file}: refused; ${count - 1} attempts counted since ${view.start} reach the cap of ${view.policy.cap}; ${link}`,
    };
  }
  if (allowRepeat) {
    return null;
  }
  if (isLikelyCapped({ view, file })) {
    return {
      reason: "likely-capped",
      message: `${file}: refused; HTTP 429s in two different weeks mean it's probably at its yearly cap; ${link}, or pass --allow-repeat to try once more`,
    };
  }

  const earlier = unsuccessfulBefore({ view, file, before: id });
  if (earlier) {
    const result = view.outcomes.get(earlier.id)?.result;
    const how = result ? `ended "${result}"` : "has no outcome";
    return {
      reason: "needs-allow-repeat",
      message: `${file}: refused; an earlier attempt at ${earlier.at} ${how}; check it, then pass --allow-repeat to try again`,
    };
  }

  return null;
};

/**
 * Count a file's attempts: its reservations in the count window, minus refused ones. A
 * reservation with no outcome counts.
 *
 * @param {{ ledger: Ledger, file: string }} opts `file` is `<product>/<fileName>`
 * @returns {Promise<number>}
 */
export const count = async ({ ledger, file }) => {
  const { entries } = await read(ledger);

  return countedFor({ view: viewOf({ entries, policy: ledger.policy, now: ledger.now() }), file })
    .length;
};

/**
 * Reserve an attempt: append and flush a `reserve` record, then decide with it counted. A refusal
 * appends an outcome with `sent: false`. Send only on `action: "send"`, then `recordOutcome`.
 *
 * @param {{ ledger: Ledger, file: string, path: string, allowRepeat?: boolean }} opts `file` is
 *   `<product>/<fileName>`; `path` is the listing path, with any year folder
 * @returns {Promise<Reservation>}
 * @throws {StopError} for a bad line in any host's file, before anything is appended
 */
export const reserve = async ({ ledger, file, path, allowRepeat = false }) => {
  // Read every host's file first, so a bad line stops the run before this one is appended to.
  await read(ledger);
  const id = nextId({ ledger });
  const record = await append({
    ledger,
    build: (at) => ({
      v: /** @type {const} */ (1),
      type: /** @type {const} */ ("reserve"),
      id,
      at,
      file,
      path,
      runId: ledger.runId,
      host: ledger.host,
      pid: process.pid,
    }),
  });

  const { entries } = await read(ledger);
  const view = viewOf({ entries, policy: ledger.policy, now: ledger.now() });
  const refusal = decide({ view, reserve: record, allowRepeat });
  if (!refusal) {
    return { action: "send", id, count: countedFor({ view, file }).length };
  }

  await append({
    ledger,
    build: (at) => ({
      v: /** @type {const} */ (1),
      type: /** @type {const} */ ("outcome"),
      id,
      at,
      sent: false,
      result: refusal.reason,
    }),
  });

  return { action: SKIP_REFUSALS.has(refusal.reason) ? "skip" : "stop", id, ...refusal };
};

/**
 * Record how a sent attempt ended. A download's HTTP 429 is `quota-429`, which blocks the key.
 *
 * @param {{
 *   ledger: Ledger,
 *   id: string,
 *   result: SentResult,
 *   detail?: Record<string, unknown>,
 * }} opts `detail` holds non-secret facts only; URLs go in without their query string
 * @returns {Promise<OutcomeRecord>}
 */
export const recordOutcome = ({ ledger, id, result, detail }) =>
  append({
    ledger,
    build: (at) => ({
      v: /** @type {const} */ (1),
      type: /** @type {const} */ ("outcome"),
      id,
      at,
      sent: true,
      result,
      ...(detail && { detail }),
    }),
  });

/**
 * Record an HTTP 429 on a call that isn't a download. It blocks the key like a download's 429.
 *
 * @param {{ ledger: Ledger, call: string, detail?: Record<string, unknown> }} opts `call` names
 *   the call, such as `listing`
 * @returns {Promise<import("./ledger/records.mjs").BlockRecord>}
 */
export const recordBlock = ({ ledger, call, detail }) =>
  append({
    ledger,
    build: (at) => ({
      v: /** @type {const} */ (1),
      type: /** @type {const} */ ("block"),
      id: nextId({ ledger, prefix: "b" }),
      at,
      call,
      ...(detail && { detail }),
    }),
  });

/**
 * Lift a block by hand.
 *
 * @param {{ ledger: Ledger }} opts
 * @returns {Promise<import("./ledger/records.mjs").UnblockRecord>}
 */
export const recordUnblock = ({ ledger }) =>
  append({
    ledger,
    build: (at) => ({
      v: /** @type {const} */ (1),
      type: /** @type {const} */ ("unblock"),
      id: nextId({ ledger, prefix: "u" }),
      at,
    }),
  });

/**
 * Record a remote store's copy that failed its checks when pulled.
 *
 * @param {{
 *   ledger: Ledger,
 *   location: string,
 *   path: string,
 *   etag: string,
 *   reason: string,
 *   detail: string,
 * }} opts `path` is the store path
 * @returns {Promise<import("./ledger/records.mjs").BadRecord>}
 */
export const recordBad = ({ ledger, location, path, etag, reason, detail }) =>
  append({
    ledger,
    build: (at) => ({
      v: /** @type {const} */ (1),
      type: /** @type {const} */ ("bad"),
      id: nextId({ ledger, prefix: "x" }),
      at,
      location,
      path,
      etag,
      reason,
      detail,
    }),
  });

/**
 * @param {{ location: string, path: string, etag: string }} copy
 * @returns {string} the key `badCopies` maps by
 */
export const badKey = ({ location, path, etag }) => `${location}\n${path}\n${etag}`;

/**
 * @param {{ ledger: Ledger }} opts
 * @returns {Promise<Map<string, import("./ledger/records.mjs").BadRecord>>} every host's `bad`
 *   records by `badKey`, the latest for each
 */
export const badCopies = async ({ ledger }) => {
  const { entries } = await read(ledger);

  return new Map(
    entries.flatMap(({ record }) => (record.type === "bad" ? [[badKey(record), record]] : [])),
  );
};

/**
 * @param {{ ledger: Ledger }} opts
 * @returns {Promise<BlockState>} whether the key is blocked, across all hosts' files
 */
export const blockState = async ({ ledger }) => {
  const { entries } = await read(ledger);

  return blockIn(viewOf({ entries, policy: ledger.policy, now: ledger.now() }));
};

/**
 * @param {{ hosts: HostFile[], now: string, except?: string | null }} opts `except` is this host
 * @returns {HostFile[]} other hosts whose last record is under 10 minutes old
 */
export const recentHosts = ({ hosts, now, except }) =>
  hosts.filter(
    (h) =>
      h.host !== except && h.lastAt !== null && elapsedMs({ from: h.lastAt, to: now }) < RECENT_MS,
  );

/**
 * Warn about other hosts that wrote under 10 minutes ago, since another machine may be running.
 * A download run calls this at start, and continues.
 *
 * @param {{ ledger: Ledger }} opts
 * @returns {Promise<void>}
 */
export const warnRecentHosts = async ({ ledger }) => {
  const { hosts } = await read(ledger);
  for (const h of recentHosts({ hosts, now: ledger.now(), except: ledger.host })) {
    ledger.warn(
      `host ${h.host} wrote its last record at ${h.lastAt}, under 10 minutes ago; it may be running now`,
    );
  }
};

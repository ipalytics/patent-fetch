import { hostname as osHostname } from "node:os";
import { join } from "node:path";

import { elapsedDays, nowUtc, parseDuration } from "../dates.mjs";
import { StopError, UsageError } from "../errors.mjs";
import {
  blockIn,
  blockState,
  countedFor,
  isLikelyCapped,
  ledgerLocation,
  openLedger,
  recentHosts,
  recordUnblock,
  viewOf,
} from "../ledger.mjs";
import { requireLedgerDir } from "../ledger/enabled.mjs";
import { attemptsFile, createHostFile, listHosts, readLedger } from "../ledger/files.mjs";
import {
  checkHostName,
  findHost,
  hostFile,
  isHostName,
  loadHost,
  resolveHost,
  sanitizeHostName,
  saveHost,
} from "../ledger/host.mjs";
import { parseOnBusy, removeLock } from "../ledger/lock.mjs";
import { withRun } from "../ledger/run.mjs";
import { withStop } from "../stop.mjs";

/** @typedef {import("../ledger.mjs").BlockState} BlockState */
/** @typedef {import("../ledger/records.mjs").LedgerRecord} LedgerRecord */
/** @typedef {Record<string, string | undefined>} Env */

/**
 * The flags every `ledger` subcommand takes.
 *
 * @typedef {object} LedgerArgs
 * @property {string} [ledgerDir] `--ledger-dir`; `PATENT_FETCH_LEDGER_DIR` when missing
 * @property {string} source `--source`
 * @property {string} keyLabel `--key-label`
 * @property {string} [host] `--host`
 * @property {Env} env
 */

/**
 * Asks the user a question on a terminal.
 *
 * @typedef {object} Prompt
 * @property {(question: string) => Promise<string>} ask
 * @property {(text: string) => void} say
 */

/**
 * @typedef {object} HostStatus
 * @property {string} host
 * @property {string | null} lastAt
 * @property {number | null} ageDays
 * @property {boolean} recent another host whose last record is under 10 minutes old
 */

/**
 * @typedef {object} FileStatus
 * @property {string} file
 * @property {number} count counted attempts in the window
 * @property {string} lastAttempt the latest reservation's time
 * @property {boolean} unresolved whether a reservation has no outcome
 * @property {boolean} capped at the cap
 * @property {boolean} likelyCapped HTTP 429s in two reset weeks
 * @property {string | null} link the manual download link, for a capped or likely capped file
 */

/**
 * @typedef {object} StatusReport
 * @property {string} ledger the ledger's directory
 * @property {string | null} host this machine's host name, when known
 * @property {string} now
 * @property {string} windowStart
 * @property {number} cap
 * @property {BlockState} block
 * @property {HostStatus[]} hosts
 * @property {FileStatus[]} files
 * @property {LedgerRecord[]} [records] one file's records, when a file was asked for
 */

const MAX_ASKS = 5;
const FILE_RE = /^[^/?#\s]+\/[^/?#\s]+$/;

/**
 * Ask for a host name until a free, valid one is given.
 *
 * @param {{ prompt: Prompt, taken: string[], saved: string | null, suggestion: string }} opts
 * @returns {Promise<string>}
 */
const askHost = async ({ prompt, taken, saved, suggestion }) => {
  prompt.say(
    taken.length > 0
      ? `Host names already in this ledger: ${taken.join(", ")}`
      : "No host names in this ledger yet.",
  );

  for (let i = 0; i < MAX_ASKS; i++) {
    const answer = (await prompt.ask(`Host name for this machine [${suggestion}]: `)).trim();
    const name = answer || suggestion;
    if (!isHostName(name)) {
      prompt.say(`"${name}" isn't valid: use lowercase letters, digits, and hyphens, up to 63.`);
    } else if (taken.includes(name) && name !== saved) {
      prompt.say(`"${name}" is another host's; choose a different name.`);
    } else {
      return name;
    }
  }

  throw new UsageError("--host: no valid host name given");
};

/**
 * Choose this machine's host name and create its empty ledger file. On a terminal it lists the
 * names in use and asks; without one, `--host` (or `PATENT_FETCH_HOST`) is required.
 *
 * @param {LedgerArgs & { prompt?: Prompt, hostname?: string }} opts `prompt` is `undefined` with
 *   no terminal; `hostname` is the machine's, for the suggestion
 * @returns {Promise<{ path: string, notices: string[] }>} the file created, and notices for stderr
 * @throws {StopError} when this host's file already exists
 */
export const ledgerInit = async ({
  ledgerDir,
  source,
  keyLabel,
  host,
  env,
  prompt,
  hostname = osHostname(),
}) => {
  const { dir } = ledgerLocation({
    ledgerDir: requireLedgerDir({ ledgerDir, env }),
    source,
    keyLabel,
  });
  const taken = await listHosts(dir);
  const saved = await loadHost(env);
  const flag = host !== undefined ? "--host" : "PATENT_FETCH_HOST";
  const override = host ?? (env.PATENT_FETCH_HOST || undefined);

  let name;
  if (override !== undefined) {
    name = checkHostName({ name: override, flag });
    if (taken.includes(name) && name !== saved) {
      throw new UsageError(`${flag}: "${name}" is another host's in ${dir}; choose another name`);
    }
  } else if (!prompt) {
    throw new UsageError("--host: required when there's no terminal");
  } else {
    name = await askHost({ prompt, taken, saved, suggestion: saved ?? sanitizeHostName(hostname) });
  }

  const path = join(dir, attemptsFile(name));
  if (taken.includes(name) || !(await createHostFile(path))) {
    throw new StopError(`${path} already exists; the ledger is already initialized for ${name}`);
  }

  const notices = [];
  if (name !== saved) {
    await saveHost({ name, env });
    notices.push(
      saved
        ? `host name changed from ${saved} to ${name}, saved in ${hostFile(env)}`
        : `host name ${name} saved in ${hostFile(env)}`,
    );
  }

  return { path, notices };
};

/**
 * Report counts, the block, and each host's last record, reading without the lock. Runs without
 * a host name; then every host whose last record is under 10 minutes old is flagged.
 *
 * @param {LedgerArgs & {
 *   file?: string,
 *   now?: () => string,
 *   warn: (message: string) => void,
 * }} opts `file` is `<product>/<fileName>`, to show its records
 * @returns {Promise<StatusReport>}
 * @throws {StopError} when the ledger directory doesn't exist
 */
export const ledgerStatus = async ({
  ledgerDir,
  source,
  keyLabel,
  host,
  env,
  file,
  now = nowUtc,
  warn,
}) => {
  const { dir, policy } = ledgerLocation({
    ledgerDir: requireLedgerDir({ ledgerDir, env }),
    source,
    keyLabel,
  });
  if (file !== undefined && !FILE_RE.test(file)) {
    throw new UsageError(`ledger status: "${file}" isn't <product>/<file>`);
  }

  const me = await findHost({ host, env });
  const ledger = await readLedger({ dir, warn });
  if (!ledger) {
    throw new StopError(`no ledger at ${dir}; run \`patent-fetch ledger init\` to create one`);
  }

  const at = now();
  const view = viewOf({ entries: ledger.entries, policy, now: at });
  const recent = new Set(recentHosts({ hosts: ledger.hosts, now: at, except: me }));
  const hosts = ledger.hosts.map((h) => ({
    host: h.host,
    lastAt: h.lastAt,
    ageDays: h.lastAt === null ? null : elapsedDays({ from: h.lastAt, to: at }),
    recent: recent.has(h),
  }));

  /** @type {Map<string, import("../ledger/records.mjs").ReserveRecord>} latest per file */
  const latest = new Map();
  for (const r of view.reserves.values()) {
    if (file === undefined || r.file === file) {
      latest.set(r.file, r);
    }
  }

  const files = [...latest.values()]
    .toSorted((a, b) => (a.file < b.file ? -1 : 1))
    .map((r) => {
      const count = countedFor({ view, file: r.file }).length;
      const capped = count >= policy.cap;
      const likelyCapped = isLikelyCapped({ view, file: r.file });
      const unresolved = [...view.reserves.values()].some(
        (x) => x.file === r.file && !view.outcomes.has(x.id),
      );

      return {
        file: r.file,
        count,
        lastAttempt: r.at,
        unresolved,
        capped,
        likelyCapped,
        link: capped || likelyCapped ? policy.manualLink({ file: r.file, path: r.path }).url : null,
      };
    });

  /** @type {StatusReport} */
  const report = {
    ledger: dir,
    host: me,
    now: at,
    windowStart: view.start,
    cap: policy.cap,
    block: blockIn(view),
    hosts,
    files,
  };
  if (file !== undefined) {
    report.records = view.entries
      .map(({ record }) => record)
      .filter(
        (r) =>
          (r.type === "reserve" && r.file === file) ||
          (r.type === "outcome" && view.reserves.get(r.id)?.file === file),
      );
  }

  return report;
};

/**
 * @param {LedgerRecord} r
 * @returns {string}
 */
const formatRecord = (r) => {
  switch (r.type) {
    case "reserve":
      return `${r.at}  reserve  ${r.id}  host ${r.host}`;
    case "outcome":
      return `${r.at}  outcome  ${r.id}  ${r.sent ? "sent" : "not sent"}: ${r.result}`;
    case "block":
      return `${r.at}  block    ${r.id}  ${r.call}`;
    case "bad":
      return `${r.at}  bad      ${r.id}  ${r.location} ${r.path} (${r.reason})`;
    default:
      return `${r.at}  unblock  ${r.id}`;
  }
};

/**
 * @param {StatusReport} report
 * @returns {string} the report as text
 */
export const formatStatus = (report) => {
  const lines = [
    `ledger ${report.ledger}, host ${report.host ?? "(none)"}`,
    `counting since ${report.windowStart}, cap ${report.cap} per file`,
  ];

  const { block } = report;
  if (block.blocked) {
    const what = block.file ? `download of ${block.file}` : `${block.call} call`;
    lines.push(
      `BLOCKED: HTTP 429 at ${block.at} (${what}); lifts at ${block.lifts}, or run \`patent-fetch ledger unblock\``,
    );
  }

  lines.push("hosts (last record, not last sync):");
  for (const h of report.hosts) {
    const age = h.lastAt ? `last record ${h.lastAt} (${h.ageDays} days ago)` : "no records";
    const flag = h.recent ? "; under 10 minutes ago, may be running now" : "";
    lines.push(`  ${h.host}  ${age}${flag}`);
  }

  lines.push("files:");
  if (report.files.length === 0) {
    lines.push("  (none)");
  }
  for (const f of report.files) {
    const flags = [
      f.unresolved && "unresolved",
      f.capped && "capped",
      f.likelyCapped && "likely capped",
      f.link,
    ].filter(Boolean);
    lines.push(
      `  ${f.file}  ${f.count} counted, last ${f.lastAttempt}  ${flags.join("  ")}`.trimEnd(),
    );
  }

  if (report.records) {
    lines.push("records:", ...report.records.map((r) => `  ${formatRecord(r)}`));
  }

  return lines.join("\n");
};

/**
 * Remove this host's lock by hand.
 *
 * @param {LedgerArgs} opts
 * @returns {Promise<string>} a note for stderr
 */
export const ledgerUnlock = async ({ ledgerDir, source, keyLabel, host, env }) => {
  const { dir } = ledgerLocation({
    ledgerDir: requireLedgerDir({ ledgerDir, env }),
    source,
    keyLabel,
  });
  const { path, removed } = await removeLock({ dir, host: await resolveHost({ host, env }) });

  return removed ? `removed ${path}` : `no lock at ${path}`;
};

/**
 * Append an `unblock` record under the lock, when the key is blocked.
 *
 * @param {LedgerArgs & {
 *   onBusy?: string,
 *   waitMax?: string,
 *   now?: () => string,
 *   sleep?: (ms: number) => Promise<unknown>,
 *   warn: (message: string) => void,
 * }} opts `onBusy` and `waitMax` are `--on-busy` and `--wait-max`
 * @returns {Promise<string>} a note for stderr
 */
export const ledgerUnblock = async ({
  ledgerDir,
  source,
  keyLabel,
  host,
  env,
  onBusy = "stop",
  waitMax = "30m",
  now,
  sleep,
  warn,
}) => {
  const dir = requireLedgerDir({ ledgerDir, env });
  ledgerLocation({ ledgerDir: dir, source, keyLabel });
  const mode = parseOnBusy(onBusy);
  const waitMaxMs = parseDuration({ value: waitMax, flag: "--wait-max" });
  const name = await resolveHost({ host, env });
  const ledger = await openLedger({ ledgerDir: dir, source, keyLabel, host: name, now, warn, env });

  return withStop({
    warn,
    fn: (stop) =>
      withRun({
        ledger,
        stop,
        onBusy: mode,
        waitMaxMs,
        sleep,
        fn: async () => {
          const block = await blockState({ ledger });
          if (!block.blocked) {
            return "the key isn't blocked; nothing to unblock";
          }

          await recordUnblock({ ledger });
          return `unblocked: the HTTP 429 at ${block.at} no longer blocks the key`;
        },
      }),
  });
};

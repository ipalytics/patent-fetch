import assert from "node:assert/strict";
import { readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";

import {
  formatStatus,
  ledgerInit,
  ledgerStatus,
  ledgerUnblock,
  ledgerUnlock,
} from "../lib/actions/ledger.mjs";
import { openLedger } from "../lib/ledger.mjs";
import { lockPath } from "../lib/ledger/lock.mjs";
import { withRun } from "../lib/ledger/run.mjs";
import { cliWith, clock, jsonl, outcomeRec, put, reserveRec, tempDir } from "./helpers.mjs";

const FILE = "PTGRXML/ipg240102.zip";
const LINK = "https://data.uspto.gov/ui/datasets/products/files/PTGRXML/2024/ipg240102.zip";

/**
 * A ledger root and a state dir. `files` maps host names to their records.
 *
 * @param {{ files?: Record<string, object[]>, saved?: string }} [opts]
 */
const setup = async ({ files = {}, saved } = {}) => {
  const ledgerDir = await tempDir();
  const state = await tempDir();
  const dir = join(ledgerDir, "uspto", "default");
  for (const [host, records] of Object.entries(files)) {
    await put({ path: join(dir, `attempts.${host}.jsonl`), text: jsonl(records) });
  }
  if (saved) {
    await put({ path: join(state, "patent-fetch", "host"), text: `${saved}\n` });
  }

  const env = { XDG_STATE_HOME: state };
  /** @type {string[]} */
  const warnings = [];
  const args = { ledgerDir, source: "uspto", keyLabel: "default", env };
  return {
    ledgerDir,
    state,
    dir,
    env,
    args,
    warnings,
    warn: (/** @type {string} */ m) => warnings.push(m),
  };
};

/**
 * A prompt that answers from a list and records what it said.
 *
 * @param {string[]} answers
 */
const fakePrompt = (answers) => {
  /** @type {string[]} */
  const said = [];
  /** @type {string[]} */
  const asked = [];
  return {
    said,
    asked,
    prompt: {
      /** @param {string} q */
      ask: async (q) => {
        asked.push(q);
        return answers.shift() ?? "";
      },
      /** @param {string} t */
      say: (t) => said.push(t),
    },
  };
};

/**
 * Attempts on consecutive days in October 2026.
 *
 * @param {{ n: number, result?: string }} opts
 */
const attempts = ({ n, result = "ok" }) =>
  Array.from({ length: n }, (_, i) => {
    const day = String(i + 1).padStart(2, "0");
    return [
      reserveRec({ id: `x.${i + 1}`, at: `2026-10-${day}T10:00:00.000Z` }),
      outcomeRec({ id: `x.${i + 1}`, at: `2026-10-${day}T10:05:00.000Z`, result }),
    ];
  }).flat();

const NOW = "2026-11-14T12:00:00.000Z";

/** Records of a 429 on Wednesday 2026-11-11. */
const BLOCKED = [
  reserveRec({ id: "q", at: "2026-11-11T10:00:00.000Z" }),
  outcomeRec({ id: "q", at: "2026-11-11T10:00:00.000Z", result: "quota-429" }),
];

describe("ledger init", () => {
  test("init on a terminal accepts the suggestion, saves it outside the ledger, and creates the file", async () => {
    const { args, dir, state } = await setup();
    const { prompt, said, asked } = fakePrompt([""]);

    const { path, notices } = await ledgerInit({ ...args, prompt, hostname: "Studio.local" });

    assert.equal(path, join(dir, "attempts.studio.jsonl"));
    assert.deepEqual(said, ["No host names in this ledger yet."]);
    assert.deepEqual(asked, ["Host name for this machine [studio]: "]);
    assert.equal(await readFile(path, "utf8"), "");
    assert.equal(await readFile(join(state, "patent-fetch", "host"), "utf8"), "studio\n");
    assert.deepEqual(notices, [`host name studio saved in ${join(state, "patent-fetch", "host")}`]);
    assert.deepEqual(await readdir(dir), ["attempts.studio.jsonl"]);
  });

  test("a second machine with a taken suggestion is asked again, and other files are untouched", async () => {
    const other = [reserveRec({ id: "m.1", at: "2026-11-01T10:00:00.000Z" })];
    const { args, dir } = await setup({ files: { "macbook-pro": other } });
    const { prompt, said } = fakePrompt(["", "Bad Name", "studio"]);

    const { path } = await ledgerInit({ ...args, prompt, hostname: "MacBook-Pro.local" });

    assert.equal(path, join(dir, "attempts.studio.jsonl"));
    assert.deepEqual(said, [
      "Host names already in this ledger: macbook-pro",
      '"macbook-pro" is another host\'s; choose a different name.',
      '"Bad Name" isn\'t valid: use lowercase letters, digits, and hyphens, up to 63.',
    ]);
    assert.equal(await readFile(join(dir, "attempts.macbook-pro.jsonl"), "utf8"), jsonl(other));
  });

  test("init without a terminal needs --host", async () => {
    const { args } = await setup();
    await assert.rejects(ledgerInit({ ...args }), {
      name: "UsageError",
      message: "--host: required when there's no terminal",
    });
  });

  test("an empty PATENT_FETCH_HOST counts as unset", async () => {
    const { args, env, dir } = await setup();
    const withEmpty = { ...args, env: { ...env, PATENT_FETCH_HOST: "" } };

    await assert.rejects(ledgerInit(withEmpty), {
      name: "UsageError",
      message: "--host: required when there's no terminal",
    });

    const { prompt, asked } = fakePrompt([""]);
    const { path } = await ledgerInit({ ...withEmpty, prompt, hostname: "Studio.local" });
    assert.deepEqual(asked, ["Host name for this machine [studio]: "]);
    assert.equal(path, join(dir, "attempts.studio.jsonl"));
  });

  test("init without a terminal uses --host, and refuses a taken one", async () => {
    const { args, dir } = await setup({ files: { laptop: [] } });
    await assert.rejects(ledgerInit({ ...args, host: "laptop" }), {
      name: "UsageError",
      message: `--host: "laptop" is another host's in ${dir}; choose another name`,
    });

    const { path } = await ledgerInit({ ...args, host: "ci-1" });
    assert.equal(path, join(dir, "attempts.ci-1.jsonl"));
  });

  test("init on an initialized host stops and changes nothing", async () => {
    const records = [reserveRec({ id: "s.1", at: "2026-11-01T10:00:00.000Z" })];
    const { args, dir } = await setup({ files: { studio: records }, saved: "studio" });
    const path = join(dir, "attempts.studio.jsonl");
    const message = `${path} already exists; the ledger is already initialized for studio`;

    await assert.rejects(ledgerInit({ ...args, prompt: fakePrompt([""]).prompt }), {
      name: "StopError",
      message,
    });
    await assert.rejects(ledgerInit({ ...args, host: "studio" }), { name: "StopError", message });
    assert.equal(await readFile(path, "utf8"), jsonl(records));
  });

  test("ledger init runs as documented, with no terminal", async () => {
    const cwd = await tempDir();
    const state = await tempDir();
    const ledger = join(cwd, "l");
    const { code, stdout, stderr } = await cliWith(
      { XDG_STATE_HOME: state },
      "ledger",
      "init",
      "--ledger-dir",
      ledger,
      "--host",
      "studio",
    );
    assert.equal(code, 0, stderr);
    assert.equal(stdout, `${join(ledger, "uspto", "default", "attempts.studio.jsonl")}\n`);
    assert.equal(await readFile(join(state, "patent-fetch", "host"), "utf8"), "studio\n");
  });
});

describe("ledger status", () => {
  test("status shows a capped file with its link, each host's age, and no lock needed", async () => {
    const { args, dir, warn } = await setup({
      files: {
        studio: attempts({ n: 15 }),
        laptop: [
          reserveRec({
            id: "l.1",
            at: "2026-11-14T11:55:00.000Z",
            file: "APPXML/ipa240104.zip",
            path: "APPXML/2024/ipa240104.zip",
          }),
        ],
      },
      saved: "studio",
    });
    await writeFile(
      lockPath({ dir, host: "studio" }),
      JSON.stringify({ pid: process.pid, hostname: hostname(), runId: "x", startedAt: NOW }),
    );

    const report = await ledgerStatus({ ...args, now: () => NOW, warn });

    assert.deepEqual(report, {
      ledger: dir,
      host: "studio",
      now: NOW,
      windowStart: "2025-11-14T12:00:00.000Z",
      cap: 15,
      block: { blocked: false },
      hosts: [
        { host: "laptop", lastAt: "2026-11-14T11:55:00.000Z", ageDays: 0, recent: true },
        { host: "studio", lastAt: "2026-10-15T10:05:00.000Z", ageDays: 30, recent: false },
      ],
      files: [
        {
          file: "APPXML/ipa240104.zip",
          count: 1,
          lastAttempt: "2026-11-14T11:55:00.000Z",
          unresolved: true,
          capped: false,
          likelyCapped: false,
          link: null,
        },
        {
          file: FILE,
          count: 15,
          lastAttempt: "2026-10-15T10:00:00.000Z",
          unresolved: false,
          capped: true,
          likelyCapped: false,
          link: LINK,
        },
      ],
    });
    assert.equal(
      formatStatus(report),
      [
        `ledger ${dir}, host studio`,
        "counting since 2025-11-14T12:00:00.000Z, cap 15 per file",
        "hosts (last record, not last sync):",
        "  laptop  last record 2026-11-14T11:55:00.000Z (0 days ago); under 10 minutes ago, may be running now",
        "  studio  last record 2026-10-15T10:05:00.000Z (30 days ago)",
        "files:",
        "  APPXML/ipa240104.zip  1 counted, last 2026-11-14T11:55:00.000Z  unresolved",
        `  ${FILE}  15 counted, last 2026-10-15T10:00:00.000Z  capped  ${LINK}`,
      ].join("\n"),
    );
  });

  test("status with a blocked key prints the 429 and when it lifts, first", async () => {
    const { args, warn } = await setup({
      files: {
        b: [
          reserveRec({ id: "q", at: "2026-11-11T10:00:00.000Z" }),
          outcomeRec({ id: "q", at: "2026-11-11T10:00:00.000Z", result: "quota-429" }),
        ],
      },
    });

    const report = await ledgerStatus({ ...args, now: () => NOW, warn });

    assert.deepEqual(report.block, {
      blocked: true,
      at: "2026-11-11T10:00:00.000Z",
      lifts: "2026-11-15T00:00:00.000Z",
      call: "download",
      file: FILE,
      path: "PTGRXML/2024/ipg240102.zip",
    });
    assert.equal(
      formatStatus(report).split("\n")[2],
      `BLOCKED: HTTP 429 at 2026-11-11T10:00:00.000Z (download of ${FILE}); lifts at 2026-11-15T00:00:00.000Z, or run \`patent-fetch ledger unblock\``,
    );
  });

  test("status runs without a host name, flagging every recent host; a 9-day-old host shows its age", async () => {
    const { args, warn } = await setup({
      files: {
        a: [reserveRec({ id: "a.1", at: "2026-11-14T11:59:00.000Z" })],
        studio: [reserveRec({ id: "s.1", at: "2026-11-05T12:00:00.000Z" })],
      },
    });

    const report = await ledgerStatus({ ...args, now: () => NOW, warn });

    assert.equal(report.host, null);
    assert.deepEqual(report.hosts, [
      { host: "a", lastAt: "2026-11-14T11:59:00.000Z", ageDays: 0, recent: true },
      { host: "studio", lastAt: "2026-11-05T12:00:00.000Z", ageDays: 9, recent: false },
    ]);
  });

  test("status of one file prints its records and count", async () => {
    const { args, warn } = await setup({ files: { b: attempts({ n: 2 }) } });

    const report = await ledgerStatus({ ...args, file: FILE, now: () => NOW, warn });

    assert.equal(report.files[0]?.count, 2);
    assert.deepEqual(
      report.records?.map((r) => [r.type, r.id]),
      [
        ["reserve", "x.1"],
        ["outcome", "x.1"],
        ["reserve", "x.2"],
        ["outcome", "x.2"],
      ],
    );
    assert.deepEqual(formatStatus(report).split("\n").slice(-5), [
      "records:",
      "  2026-10-01T10:00:00.000Z  reserve  x.1  host a",
      "  2026-10-01T10:05:00.000Z  outcome  x.1  sent: ok",
      "  2026-10-02T10:00:00.000Z  reserve  x.2  host a",
      "  2026-10-02T10:05:00.000Z  outcome  x.2  sent: ok",
    ]);
  });

  test("status --json prints the report on stdout", async () => {
    const { ledgerDir, state } = await setup({ files: { b: attempts({ n: 1 }) } });
    const { code, stdout } = await cliWith(
      { XDG_STATE_HOME: state, PATENT_FETCH_LEDGER_DIR: ledgerDir },
      "ledger",
      "status",
      "--json",
    );
    assert.equal(code, 0);
    const report = JSON.parse(stdout);
    assert.deepEqual(
      report.files.map((/** @type {{ file: string, count: number }} */ f) => [f.file, f.count]),
      [[FILE, 1]],
    );
  });
});

describe("ledger unblock", () => {
  test("unblock lifts a block recorded in another host's file", async () => {
    const { args, dir, warn } = await setup({ files: { a: [], b: BLOCKED } });
    const c = clock(NOW);

    const note = await ledgerUnblock({ ...args, host: "a", now: c.now, warn });

    assert.equal(
      note,
      "unblocked: the HTTP 429 at 2026-11-11T10:00:00.000Z no longer blocks the key",
    );
    const lines = (await readFile(join(dir, "attempts.a.jsonl"), "utf8")).trimEnd().split("\n");
    assert.deepEqual(
      lines.map((l) => JSON.parse(l).type),
      ["unblock"],
    );
    const report = await ledgerStatus({ ...args, now: c.now, warn });
    assert.deepEqual(report.block, { blocked: false });
    assert.deepEqual(await readdir(dir), ["attempts.a.jsonl", "attempts.b.jsonl"]);
  });

  test("unblock with no block exits 0 with a note and appends nothing", async () => {
    const { args, dir, warn } = await setup({ files: { a: [] } });
    const note = await ledgerUnblock({ ...args, host: "a", now: () => NOW, warn });
    assert.equal(note, "the key isn't blocked; nothing to unblock");
    assert.equal(await readFile(join(dir, "attempts.a.jsonl"), "utf8"), "");
  });

  test("unblock with a busy lock stops by default, naming the holder", async () => {
    const { args, dir, warn } = await setup({ files: { a: [], b: BLOCKED } });
    await writeFile(
      lockPath({ dir, host: "a" }),
      JSON.stringify({ pid: process.pid, hostname: hostname(), runId: "other", startedAt: NOW }),
    );
    await assert.rejects(ledgerUnblock({ ...args, host: "a", now: () => NOW, warn }), {
      name: "StopError",
      message: new RegExp(`held by ${hostname()} pid ${process.pid} since ${NOW} \\(run other\\)`),
    });
  });

  test("unblock --on-busy wait takes the lock once it's released", async () => {
    const { args, dir, warn } = await setup({ files: { a: [], b: BLOCKED } });
    const lock = lockPath({ dir, host: "a" });
    await writeFile(
      lock,
      JSON.stringify({ pid: process.pid, hostname: hostname(), runId: "other", startedAt: NOW }),
    );

    const note = await ledgerUnblock({
      ...args,
      host: "a",
      onBusy: "wait",
      waitMax: "1m",
      now: () => NOW,
      sleep: () => unlink(lock),
      warn,
    });
    assert.match(note, /^unblocked/);
  });

  test("unblock rejects a bad --on-busy or --wait-max", async () => {
    const { args, warn } = await setup({ files: { a: [] } });
    await assert.rejects(ledgerUnblock({ ...args, host: "a", onBusy: "maybe", warn }), {
      name: "UsageError",
      message: '--on-busy: must be stop or wait, got "maybe"',
    });
    await assert.rejects(ledgerUnblock({ ...args, host: "a", waitMax: "soon", warn }), {
      name: "UsageError",
      message: /^--wait-max: /,
    });
  });

  test("unblock with no host name stops, saying to run ledger init", async () => {
    const { ledgerDir, state } = await setup({ files: { a: [] } });
    const { code, stderr } = await cliWith(
      { XDG_STATE_HOME: state },
      "ledger",
      "unblock",
      "--ledger-dir",
      ledgerDir,
    );
    assert.equal(code, 2);
    assert.equal(
      stderr,
      "patent-fetch: no host name for this machine; run `patent-fetch ledger init`, or pass --host\n",
    );
  });
});

describe("ledger unlock", () => {
  test("unlock removes this host's lock, or notes there's none", async () => {
    const { args, dir } = await setup({ files: { a: [] } });
    const lock = lockPath({ dir, host: "a" });
    await writeFile(lock, "{}");

    assert.equal(await ledgerUnlock({ ...args, host: "a" }), `removed ${lock}`);
    assert.equal(await ledgerUnlock({ ...args, host: "a" }), `no lock at ${lock}`);
  });

  test("ledger unlock exits 0 from the CLI", async () => {
    const { ledgerDir, state } = await setup({ files: { a: [] } });
    const { code, stdout, stderr } = await cliWith(
      { XDG_STATE_HOME: state },
      "ledger",
      "unlock",
      "--ledger-dir",
      ledgerDir,
      "--host",
      "a",
    );
    assert.equal(code, 0);
    assert.equal(stdout, "");
    assert.match(stderr, /^patent-fetch: no lock at /);
  });
});

describe("ledger: recent hosts", () => {
  test("a run warns about another host active under 10 minutes ago, and continues", async () => {
    const { ledgerDir } = await setup({
      files: {
        a: [],
        b: [reserveRec({ id: "b.1", at: "2026-11-14T11:59:00.000Z", host: "b" })],
        c: [reserveRec({ id: "c.1", at: "2026-11-14T11:49:00.000Z", host: "c" })],
      },
    });
    /** @type {string[]} */
    const warnings = [];
    const ledger = await openLedger({
      ledgerDir,
      host: "a",
      now: () => NOW,
      warn: (m) => warnings.push(m),
    });

    const ran = await withRun({ ledger, fn: async () => "ran" });

    assert.equal(ran, "ran");
    assert.deepEqual(warnings, [
      "host b wrote its last record at 2026-11-14T11:59:00.000Z, under 10 minutes ago; it may be running now",
    ]);
  });
});

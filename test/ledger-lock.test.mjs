import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { openLedger } from "../lib/ledger.mjs";
import { acquireLock, lockPath } from "../lib/ledger/lock.mjs";
import { withRun } from "../lib/ledger/run.mjs";
import { clock, put, tempDir } from "./helpers.mjs";

const HOST = hostname();
const CHILD = join(import.meta.dirname, "fixtures", "ledger-run-child.mjs");

/** @returns {Promise<number>} the pid of a process that has exited */
const deadPid = async () => {
  const child = spawn(process.execPath, ["-e", ""]);
  await once(child, "exit");
  assert.ok(child.pid);
  return child.pid;
};

/**
 * Write a lock file.
 *
 * @param {{ dir: string, pid: number, hostname?: string, runId?: string }} opts
 */
const writeLock = ({ dir, pid, hostname: h = HOST, runId = "old" }) =>
  writeFile(
    lockPath({ dir, host: "a" }),
    `${JSON.stringify({ pid, hostname: h, runId, startedAt: "2026-11-14T10:00:00.000Z" })}\n`,
  );

/** @param {string} path */
const exists = (path) =>
  access(path).then(
    () => true,
    () => false,
  );

/** @returns {Promise<{ root: string, dir: string }>} a ledger with an empty file for host `a` */
const ledgerDir = async () => {
  const root = await tempDir();
  const dir = join(root, "uspto", "default");
  await put({ path: join(dir, "attempts.a.jsonl"), text: "" });
  return { root, dir };
};

/**
 * Start the child run and wait until its request is in flight.
 *
 * @param {{ root: string, mode?: string }} opts
 */
const startChild = async ({ root, mode }) => {
  const child = spawn(process.execPath, [CHILD, root, ...(mode ? [mode] : [])], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d;
  });
  const [line] = await once(child.stdout, "data");
  assert.equal(String(line).trim(), "sending");
  const exited = once(child, "exit");
  return { child, exited, stderr: () => stderr };
};

/** @param {string} dir */
const recordsIn = async (dir) =>
  (await readFile(join(dir, "attempts.a.jsonl"), "utf8"))
    .trimEnd()
    .split("\n")
    .map((l) => JSON.parse(l));

describe("ledger lock: taking it", () => {
  test("a live lock is busy, naming its holder", async () => {
    const dir = await tempDir();
    await writeLock({ dir, pid: process.pid });
    await assert.rejects(acquireLock({ dir, host: "a", runId: "new", warn: () => {} }), {
      name: "StopError",
      message: `ledger is busy: ${lockPath({ dir, host: "a" })} is held by ${HOST} pid ${process.pid} since 2026-11-14T10:00:00.000Z (run old); if that process is gone, run \`patent-fetch ledger unlock\``,
    });
  });

  test("a stale lock is taken over with a warning, and released", async () => {
    const dir = await tempDir();
    const pid = await deadPid();
    await writeLock({ dir, pid });
    /** @type {string[]} */
    const warnings = [];

    const release = await acquireLock({
      dir,
      host: "a",
      runId: "new",
      warn: (m) => warnings.push(m),
    });

    assert.deepEqual(warnings, [
      `took over a stale ledger lock held by ${HOST} pid ${pid} since 2026-11-14T10:00:00.000Z (run old)`,
    ]);
    const holder = JSON.parse(await readFile(lockPath({ dir, host: "a" }), "utf8"));
    assert.deepEqual([holder.pid, holder.runId], [process.pid, "new"]);
    assert.deepEqual(await readdir(dir), ["ledger.a.lock"]);
    await release();
    assert.deepEqual(await readdir(dir), []);
  });

  test("two concurrent takeovers leave exactly one holder", async () => {
    const dir = await tempDir();
    await writeLock({ dir, pid: await deadPid() });
    const results = await Promise.allSettled(
      ["one", "two"].map((runId) => acquireLock({ dir, host: "a", runId, warn: () => {} })),
    );

    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter((r) => r.status === "rejected");
    assert.equal(won.length, 1);
    assert.equal(lost.length, 1);
    const holder = JSON.parse(await readFile(lockPath({ dir, host: "a" }), "utf8"));
    assert.match(String(lost[0]?.reason?.message), new RegExp(`\\(run ${holder.runId}\\)`));
    assert.deepEqual(await readdir(dir), ["ledger.a.lock"]);
  });

  test("a lock naming another hostname is busy, whatever its pid", async () => {
    const dir = await tempDir();
    await writeLock({ dir, pid: await deadPid(), hostname: "elsewhere" });
    await assert.rejects(acquireLock({ dir, host: "a", runId: "new", warn: () => {} }), {
      name: "StopError",
      message: /held by elsewhere pid/,
    });
  });

  test("--on-busy wait takes the lock once it's released", async () => {
    const dir = await tempDir();
    await writeLock({ dir, pid: process.pid });
    const c = clock("2026-11-14T12:00:00.000Z");
    /** @type {number[]} */
    const sleeps = [];

    const release = await acquireLock({
      dir,
      host: "a",
      runId: "new",
      warn: () => {},
      onBusy: "wait",
      waitMaxMs: 60_000,
      now: c.now,
      sleep: async (ms) => {
        sleeps.push(ms);
        c.at = "2026-11-14T12:00:05.000Z";
        await unlink(lockPath({ dir, host: "a" }));
      },
    });

    assert.deepEqual(sleeps, [5000]);
    await release();
  });

  test("--on-busy wait reports each poll with the holder and the time waited", async () => {
    const dir = await tempDir();
    await writeLock({ dir, pid: process.pid });
    const c = clock("2026-11-14T12:00:00.000Z");
    /** @type {unknown[]} */
    const events = [];
    let polls = 0;

    const release = await acquireLock({
      dir,
      host: "a",
      runId: "new",
      warn: () => {},
      onBusy: "wait",
      waitMaxMs: 60_000,
      now: c.now,
      progress: (e) => events.push(e),
      sleep: async () => {
        polls++;
        c.at = polls === 1 ? "2026-11-14T12:00:05.000Z" : "2026-11-14T12:00:10.000Z";
        if (polls === 2) {
          await unlink(lockPath({ dir, host: "a" }));
        }
      },
    });

    const holder = `held by ${HOST} pid ${process.pid} since 2026-11-14T10:00:00.000Z (run old)`;
    assert.deepEqual(events, [
      { type: "lock-busy", holder, waitedMs: 0, waitMaxMs: 60_000 },
      { type: "lock-busy", holder, waitedMs: 5000, waitMaxMs: 60_000 },
    ]);
    await release();
  });

  test("--on-busy wait gives up after --wait-max", async () => {
    const dir = await tempDir();
    await writeLock({ dir, pid: process.pid });
    const c = clock("2026-11-14T12:00:00.000Z");
    /** @type {number[]} */
    const sleeps = [];

    await assert.rejects(
      acquireLock({
        dir,
        host: "a",
        runId: "new",
        warn: () => {},
        onBusy: "wait",
        waitMaxMs: 12_000,
        now: c.now,
        sleep: async (ms) => {
          sleeps.push(ms);
          c.at = new Date(Date.parse(c.at) + ms).toISOString();
        },
      }),
      { name: "StopError", message: /^ledger is busy/ },
    );
    assert.deepEqual(sleeps, [5000, 5000, 2000]);
  });
});

describe("ledger lock: runs", () => {
  test("the lock is gone after a run throws", async () => {
    const { root, dir } = await ledgerDir();
    const ledger = await openLedger({ ledgerDir: root, host: "a", warn: () => {} });
    await assert.rejects(
      withRun({
        ledger,
        fn: async () => {
          assert.equal(await exists(lockPath({ dir, host: "a" })), true);
          throw new Error("boom");
        },
      }),
      { message: "boom" },
    );
    assert.equal(await exists(lockPath({ dir, host: "a" })), false);
  });

  test("a run records a sent attempt's outcome", async () => {
    const { root, dir } = await ledgerDir();
    const ledger = await openLedger({ ledgerDir: root, host: "a", warn: () => {} });
    const result = await withRun({
      ledger,
      fn: ({ attempt }) =>
        attempt({
          file: "PTGRXML/ipg240102.zip",
          path: "PTGRXML/2024/ipg240102.zip",
          send: async () => ({ result: "ok", detail: { bytes: 10 } }),
        }),
    });
    assert.equal(result.action === "send" && result.result, "ok");
    const lines = (await readFile(join(dir, "attempts.a.jsonl"), "utf8")).trimEnd().split("\n");
    assert.deepEqual(
      lines.map((l) => JSON.parse(l).type),
      ["reserve", "outcome"],
    );
  });
});

describe("ledger lock: signals", () => {
  test("one SIGINT lets the attempt finish, records ok, and releases the lock", async () => {
    const { root, dir } = await ledgerDir();
    const { child, exited, stderr } = await startChild({ root, mode: "finish" });

    child.kill("SIGINT");
    for (let i = 0; i < 200 && !stderr().includes("finishing"); i++) {
      await delay(25);
    }
    child.stdin.end("go\n");
    const [code] = await exited;

    assert.equal(code, 0);
    assert.equal(stderr(), "finishing ipg240102.zip, then stopping; Ctrl-C again aborts them\n");
    assert.deepEqual(
      (await recordsIn(dir)).map((r) => [r.type, r.result]),
      [
        ["reserve", undefined],
        ["outcome", "ok"],
      ],
    );
    assert.equal(await exists(lockPath({ dir, host: "a" })), false);
  });

  test("SIGTERM mid-download records aborted, releases the lock, and exits 2", async () => {
    const { root, dir } = await ledgerDir();
    const { child, exited, stderr } = await startChild({ root });

    child.kill("SIGTERM");
    const [code] = await exited;

    assert.equal(code, 2);
    assert.equal(stderr(), "interrupted by SIGTERM; recorded PTGRXML/ipg240102.zip as aborted\n");
    assert.deepEqual(
      (await recordsIn(dir)).map((r) => [r.type, r.result]),
      [
        ["reserve", undefined],
        ["outcome", "aborted"],
      ],
    );
    assert.equal(await exists(lockPath({ dir, host: "a" })), false);
  });

  test("two SIGINTs mid-download record aborted, release the lock, and exit 2", async () => {
    const { root, dir } = await ledgerDir();
    const { child, exited, stderr } = await startChild({ root });
    assert.equal(await exists(lockPath({ dir, host: "a" })), true);

    child.kill("SIGINT");
    await delay(1100);
    child.kill("SIGINT");
    const [code] = await exited;

    assert.equal(code, 2);
    assert.match(stderr(), /^interrupted by SIGINT; recorded PTGRXML\/ipg240102.zip as aborted$/m);
    assert.deepEqual(
      (await recordsIn(dir)).map((r) => [r.type, r.result]),
      [
        ["reserve", undefined],
        ["outcome", "aborted"],
      ],
    );
    assert.equal(await exists(lockPath({ dir, host: "a" })), false);
  });

  test("a second signal exits at once, leaving the reservation unresolved", async () => {
    const { root, dir } = await ledgerDir();
    const { child, exited } = await startChild({ root, mode: "ignore" });

    child.kill("SIGTERM");
    await delay(100);
    child.kill("SIGTERM");
    const [code, signal] = await exited;

    assert.deepEqual([code, signal], [null, "SIGTERM"]);
    assert.deepEqual(
      (await recordsIn(dir)).map((r) => r.type),
      ["reserve"],
    );
  });

  test("three Ctrl-Cs end the process by SIGINT before the abort's cleanup", async () => {
    const { root, dir } = await ledgerDir();
    const { child, exited } = await startChild({ root, mode: "ignore" });

    child.kill("SIGINT");
    await delay(1100);
    child.kill("SIGINT");
    await delay(1100);
    child.kill("SIGINT");
    const [code, signal] = await exited;

    assert.deepEqual([code, signal], [null, "SIGINT"]);
    assert.deepEqual(
      (await recordsIn(dir)).map((r) => r.type),
      ["reserve"],
    );
  });
});

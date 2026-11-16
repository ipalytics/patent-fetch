import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";

import {
  blockState,
  count,
  openLedger,
  recordBlock,
  recordOutcome,
  recordUnblock,
  reserve,
} from "../lib/ledger.mjs";
import { clock, jsonl, outcomeRec, put, reserveRec, tempDir } from "./helpers.mjs";

const FILE = "PTGRXML/ipg240102.zip";
const PATH = "PTGRXML/2024/ipg240102.zip";
const LINK = "https://data.uspto.gov/ui/datasets/products/files/PTGRXML/2024/ipg240102.zip";

/**
 * A ledger directory with the given host files, opened as host `a`.
 *
 * @param {{ files?: Record<string, object[]>, at?: string, env?: Record<string, string> }} opts
 *   `files` maps host names to their records
 */
const setup = async ({ files = {}, at = "2026-11-14T12:00:00.000Z", env = {} } = {}) => {
  const root = await tempDir();
  const dir = join(root, "uspto", "default");
  for (const [host, records] of Object.entries({ a: [], ...files })) {
    await put({ path: join(dir, `attempts.${host}.jsonl`), text: jsonl(records) });
  }

  const c = clock(at);
  /** @type {string[]} */
  const warnings = [];
  const ledger = await openLedger({
    ledgerDir: root,
    host: "a",
    now: c.now,
    warn: (m) => warnings.push(m),
    env,
  });

  return { ledger, c, dir, warnings };
};

/**
 * Attempts on consecutive days in October 2026, each a reserve and an outcome.
 *
 * @param {{ n: number, prefix?: string, result?: string }} opts
 */
const attempts = ({ n, prefix = "x", result = "ok" }) =>
  Array.from({ length: n }, (_, i) => {
    const day = String(i + 1).padStart(2, "0");
    const id = `${prefix}.${i + 1}`;
    return [
      reserveRec({ id, at: `2026-10-${day}T10:00:00.000Z` }),
      outcomeRec({ id, at: `2026-10-${day}T10:05:00.000Z`, result }),
    ];
  }).flat();

/**
 * A file's 429: a reserve and its `quota-429` outcome.
 *
 * @param {{ id: string, at: string }} opts
 */
const got429 = ({ id, at }) => [
  reserveRec({ id, at }),
  outcomeRec({ id, at, result: "quota-429" }),
];

describe("ledger: counting", () => {
  test("an attempt dated 366 days ago mid-year has aged out; 365 days counts", async () => {
    const { ledger } = await setup({
      at: "2026-07-01T12:00:00.000Z",
      files: {
        b: [
          reserveRec({ id: "old", at: "2025-06-30T12:00:00.000Z" }),
          reserveRec({
            id: "edge",
            at: "2025-07-01T12:00:00.000Z",
            file: "PTGRXML/ipg240109.zip",
            path: "PTGRXML/2024/ipg240109.zip",
          }),
        ],
      },
    });
    assert.equal(await count({ ledger, file: FILE }), 0);
    assert.equal(await count({ ledger, file: "PTGRXML/ipg240109.zip" }), 1);
  });

  test("on Dec 31 of a leap year, an attempt at Jan 1 00:00 still counts", async () => {
    const { ledger } = await setup({
      at: "2028-12-31T12:00:00.000Z",
      files: { b: [reserveRec({ id: "jan1", at: "2028-01-01T00:00:00.000Z" })] },
    });
    assert.equal(await count({ ledger, file: FILE }), 1);
  });

  test("refused reservations don't count; unresolved ones do", async () => {
    const { ledger } = await setup({
      files: {
        b: [
          reserveRec({ id: "refused", at: "2026-11-01T10:00:00.000Z" }),
          outcomeRec({
            id: "refused",
            at: "2026-11-01T10:00:00.000Z",
            sent: false,
            result: "quota-cap",
          }),
          reserveRec({ id: "open", at: "2026-11-02T10:00:00.000Z" }),
        ],
      },
    });
    assert.equal(await count({ ledger, file: FILE }), 1);
  });

  test("another host's attempts add to the count", async () => {
    const { ledger } = await setup({
      files: { a: attempts({ n: 2, prefix: "a" }), b: attempts({ n: 3, prefix: "b" }) },
    });
    assert.equal(await count({ ledger, file: FILE }), 5);
  });

  test("an append holding the API key is refused, and nothing is written", async () => {
    const { ledger, dir } = await setup({ env: { USPTO_API_KEY: "fake-key-123" } });
    const r = await reserve({ ledger, file: FILE, path: PATH });
    const before = await readFile(join(dir, "attempts.a.jsonl"), "utf8");

    await assert.rejects(
      recordOutcome({ ledger, id: r.id, result: "ok", detail: { header: "fake-key-123" } }),
      { message: "ledger: refused to write a record that contains the value of USPTO_API_KEY" },
    );
    assert.equal(await readFile(join(dir, "attempts.a.jsonl"), "utf8"), before);
  });
});

describe("ledger: reserve, then count", () => {
  test("a bad line in another host's file stops reserve before anything is appended", async () => {
    const { ledger, dir } = await setup();
    const theirs = join(dir, "attempts.b.jsonl");
    await put({ path: theirs, text: "not json\n" });

    await assert.rejects(reserve({ ledger, file: FILE, path: PATH }), {
      name: "StopError",
      message: `${theirs}:1: invalid ledger record: not valid JSON`,
    });
    assert.equal(await readFile(join(dir, "attempts.a.jsonl"), "utf8"), "");
  });

  test("the 15th attempt is allowed, and its reservation is on disk first", async () => {
    const { ledger, dir } = await setup({ files: { b: attempts({ n: 14 }) } });
    const r = await reserve({ ledger, file: FILE, path: PATH });
    assert.deepEqual(r, { action: "send", id: r.id, count: 15 });

    const lines = (await readFile(join(dir, "attempts.a.jsonl"), "utf8")).trimEnd().split("\n");
    const last = JSON.parse(lines.at(-1) ?? "");
    assert.equal(lines.length, 1);
    assert.deepEqual([last.type, last.id, last.file, last.path], ["reserve", r.id, FILE, PATH]);
  });

  test("the 16th attempt is refused with quota-cap and the manual link, skipping the file", async () => {
    const { ledger, dir } = await setup({ files: { b: attempts({ n: 15 }) } });
    const r = await reserve({ ledger, file: FILE, path: PATH });
    assert.deepEqual(r, {
      action: "skip",
      id: r.id,
      reason: "quota-cap",
      message: `${FILE}: refused; 15 attempts counted since 2025-11-14T12:00:00.000Z reach the cap of 15; download it by hand at ${LINK} (the website allows a few tries per file)`,
    });

    const last = JSON.parse(
      (await readFile(join(dir, "attempts.a.jsonl"), "utf8")).trimEnd().split("\n").at(-1) ?? "",
    );
    assert.deepEqual(
      [last.type, last.id, last.sent, last.result],
      ["outcome", r.id, false, "quota-cap"],
    );
    assert.equal(await count({ ledger, file: FILE }), 15);
  });

  test("--allow-repeat never lifts the cap", async () => {
    const { ledger } = await setup({ files: { b: attempts({ n: 15 }) } });
    const r = await reserve({ ledger, file: FILE, path: PATH, allowRepeat: true });
    assert.equal(r.action === "skip" && r.reason, "quota-cap");
  });

  test("a first attempt doesn't refuse itself", async () => {
    const { ledger } = await setup();
    assert.equal((await reserve({ ledger, file: FILE, path: PATH })).action, "send");
  });

  test("an earlier refused reservation doesn't need --allow-repeat", async () => {
    const { ledger } = await setup({
      files: {
        b: [
          reserveRec({ id: "r", at: "2026-11-01T10:00:00.000Z" }),
          outcomeRec({
            id: "r",
            at: "2026-11-01T10:00:00.000Z",
            sent: false,
            result: "needs-allow-repeat",
          }),
        ],
      },
    });
    assert.equal((await reserve({ ledger, file: FILE, path: PATH })).action, "send");
  });

  test("a capped file with an unresolved attempt gets quota-cap, not needs-allow-repeat", async () => {
    const { ledger } = await setup({
      files: {
        b: [...attempts({ n: 14 }), reserveRec({ id: "open", at: "2026-11-01T10:00:00.000Z" })],
      },
    });
    const r = await reserve({ ledger, file: FILE, path: PATH });
    assert.equal(r.action === "skip" && r.reason, "quota-cap");
  });

  test("an earlier unresolved attempt from another host stops the run", async () => {
    const { ledger } = await setup({
      files: { b: [reserveRec({ id: "open", at: "2026-11-01T10:00:00.000Z", host: "b" })] },
    });
    const r = await reserve({ ledger, file: FILE, path: PATH });
    assert.deepEqual(r, {
      action: "stop",
      id: r.id,
      reason: "needs-allow-repeat",
      message: `${FILE}: refused; an earlier attempt at 2026-11-01T10:00:00.000Z has no outcome; check it, then pass --allow-repeat to try again`,
    });
    assert.equal(
      (await reserve({ ledger, file: FILE, path: PATH, allowRepeat: true })).action,
      "send",
    );
  });

  test("an earlier failed attempt names its result", async () => {
    const { ledger } = await setup({ files: { b: attempts({ n: 1, result: "rejected" }) } });
    const r = await reserve({ ledger, file: FILE, path: PATH });
    assert.equal(
      r.action === "stop" && r.message,
      `${FILE}: refused; an earlier attempt at 2026-10-01T10:00:00.000Z ended "rejected"; check it, then pass --allow-repeat to try again`,
    );
  });

  test("an earlier stalled attempt needs --allow-repeat", async () => {
    const { ledger } = await setup({ files: { b: attempts({ n: 1, result: "stalled" }) } });
    const r = await reserve({ ledger, file: FILE, path: PATH });
    assert.deepEqual(
      [r.action, r.action === "stop" && r.reason, r.action === "stop" && r.message],
      [
        "stop",
        "needs-allow-repeat",
        `${FILE}: refused; an earlier attempt at 2026-10-01T10:00:00.000Z ended "stalled"; check it, then pass --allow-repeat to try again`,
      ],
    );
    assert.equal(
      (await reserve({ ledger, file: FILE, path: PATH, allowRepeat: true })).action,
      "send",
    );
  });
});

describe("ledger: HTTP 429", () => {
  test("a download 429 blocks the key mid-week, with the 429'd file's link", async () => {
    // 2026-11-11 is a Wednesday.
    const { ledger } = await setup({
      at: "2026-11-12T09:00:00.000Z",
      files: { b: got429({ id: "q", at: "2026-11-11T10:00:00.000Z" }) },
    });
    assert.deepEqual(await blockState({ ledger }), {
      blocked: true,
      at: "2026-11-11T10:00:00.000Z",
      lifts: "2026-11-15T00:00:00.000Z",
      call: "download",
      file: FILE,
      path: PATH,
    });

    const r = await reserve({
      ledger,
      file: "PTGRXML/ipg240109.zip",
      path: "PTGRXML/2024/ipg240109.zip",
    });
    assert.deepEqual(r, {
      action: "stop",
      id: r.id,
      reason: "key-blocked",
      message: `PTGRXML/ipg240109.zip: refused; the API key is blocked by an HTTP 429 at 2026-11-11T10:00:00.000Z until 2026-11-15T00:00:00.000Z (or run \`patent-fetch ledger unblock\`); that 429 may also mean ${FILE} is at its yearly cap: download it by hand at ${LINK} (the website allows a few tries per file)`,
    });
  });

  test("a 429 at Saturday 23:00 is lifted at Sunday 00:01, and a lone 429 needs no --allow-repeat", async () => {
    const { ledger } = await setup({
      at: "2026-11-15T00:01:00.000Z",
      files: { b: got429({ id: "q", at: "2026-11-14T23:00:00.000Z" }) },
    });
    assert.deepEqual(await blockState({ ledger }), { blocked: false });
    assert.equal((await reserve({ ledger, file: FILE, path: PATH })).action, "send");
  });

  test("an unblock after the 429 lifts the block", async () => {
    const { ledger } = await setup({
      at: "2026-11-12T09:00:00.000Z",
      files: { b: got429({ id: "q", at: "2026-11-11T10:00:00.000Z" }) },
    });
    await recordUnblock({ ledger });
    assert.deepEqual(await blockState({ ledger }), { blocked: false });
    assert.equal((await reserve({ ledger, file: FILE, path: PATH })).action, "send");
  });

  test("a listing 429 blocks with no link", async () => {
    const { ledger, c } = await setup({ at: "2026-11-11T10:00:00.000Z" });
    await recordBlock({ ledger, call: "listing", detail: { status: 429 } });
    c.at = "2026-11-12T09:00:00.000Z";

    const r = await reserve({ ledger, file: FILE, path: PATH });
    assert.equal(
      r.action === "stop" && r.message,
      `${FILE}: refused; the API key is blocked by an HTTP 429 at 2026-11-11T10:00:00.000Z until 2026-11-15T00:00:00.000Z (or run \`patent-fetch ledger unblock\`)`,
    );
  });

  test("a recorded quota-429 outcome blocks the key", async () => {
    const { ledger, c } = await setup({ at: "2026-11-11T10:00:00.000Z" });
    const first = await reserve({ ledger, file: FILE, path: PATH });
    await recordOutcome({ ledger, id: first.id, result: "quota-429" });
    c.at = "2026-11-11T10:00:05.000Z";
    assert.equal((await blockState({ ledger })).blocked, true);
  });

  test("429s in two reset weeks give likely-capped, which --allow-repeat lifts", async () => {
    const { ledger } = await setup({
      at: "2026-11-16T09:00:00.000Z",
      files: {
        b: [
          ...got429({ id: "q1", at: "2026-11-04T10:00:00.000Z" }),
          ...got429({ id: "q2", at: "2026-11-11T10:00:00.000Z" }),
        ],
      },
    });
    const r = await reserve({ ledger, file: FILE, path: PATH });
    assert.deepEqual(r, {
      action: "skip",
      id: r.id,
      reason: "likely-capped",
      message: `${FILE}: refused; HTTP 429s in two different weeks mean it's probably at its yearly cap; download it by hand at ${LINK} (the website allows a few tries per file), or pass --allow-repeat to try once more`,
    });
    assert.equal(
      (await reserve({ ledger, file: FILE, path: PATH, allowRepeat: true })).action,
      "send",
    );
  });

  test("a 429 older than the window doesn't count toward likely-capped", async () => {
    const { ledger } = await setup({
      at: "2026-11-16T09:00:00.000Z",
      files: {
        b: [
          ...got429({ id: "q1", at: "2025-01-05T10:00:00.000Z" }),
          ...got429({ id: "q2", at: "2026-11-11T10:00:00.000Z" }),
        ],
      },
    });
    assert.equal((await reserve({ ledger, file: FILE, path: PATH })).action, "send");
  });
});

describe("ledger: opening", () => {
  test("openLedger stops when this host's file is missing, even with other hosts' files", async () => {
    const root = await tempDir();
    const dir = join(root, "uspto", "default");
    await put({ path: join(dir, "attempts.b.jsonl"), text: "" });
    await assert.rejects(openLedger({ ledgerDir: root, host: "a", warn: () => {} }), {
      name: "StopError",
      message: `${join(dir, "attempts.a.jsonl")} is missing; run \`patent-fetch ledger init\` to create it`,
    });
  });

  test("separate key labels are separate ledgers", async () => {
    const root = await tempDir();
    await put({
      path: join(root, "uspto", "x", "attempts.a.jsonl"),
      text: jsonl(attempts({ n: 3 })),
    });
    await put({ path: join(root, "uspto", "y", "attempts.a.jsonl"), text: "" });
    const now = () => "2026-11-14T12:00:00.000Z";
    const x = await openLedger({ ledgerDir: root, keyLabel: "x", host: "a", now, warn: () => {} });
    const y = await openLedger({ ledgerDir: root, keyLabel: "y", host: "a", now, warn: () => {} });
    assert.equal(await count({ ledger: x, file: FILE }), 3);
    assert.equal(await count({ ledger: y, file: FILE }), 0);
  });

  test("a key label that isn't a plain name is a usage error", async () => {
    await assert.rejects(
      openLedger({ ledgerDir: await tempDir(), keyLabel: "../x", host: "a", warn: () => {} }),
      { name: "UsageError", message: /^--key-label: / },
    );
  });
});

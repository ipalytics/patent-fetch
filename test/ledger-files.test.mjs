import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";

import { appendRecord, readLedger } from "../lib/ledger/files.mjs";
import { jsonl, put, reserveRec, tempDir } from "./helpers.mjs";

const FIXTURES = join(import.meta.dirname, "fixtures", "ledger");

/** @param {string} name */
const readFixture = async (name) => {
  /** @type {string[]} */
  const warnings = [];
  const dir = join(FIXTURES, name);
  const result = await readLedger({ dir, warn: (m) => warnings.push(m) });
  assert.ok(result);
  return { ...result, warnings, dir };
};

/**
 * @param {{ path: string, now: string, id: string, warn?: (m: string) => void }} opts
 */
const appendReserve = ({ path, now, id, warn = () => {} }) =>
  appendRecord({
    path,
    now,
    build: (at) =>
      /** @type {import("../lib/ledger/records.mjs").ReserveRecord} */ (reserveRec({ id, at })),
    keyEnv: "USPTO_API_KEY",
    warn,
  });

describe("ledger files: reading", () => {
  test("a clean file reads in order, with no warnings", async () => {
    const { entries, hosts, warnings } = await readFixture("clean");
    assert.deepEqual(
      entries.map((e) => [e.record.type, e.record.id, e.host, e.line]),
      [
        ["reserve", "r.1", "a", 1],
        ["outcome", "r.1", "a", 2],
      ],
    );
    assert.deepEqual(hosts, [
      { host: "a", name: "attempts.a.jsonl", lastAt: "2026-11-01T10:01:00.000Z" },
    ]);
    assert.deepEqual(warnings, []);
  });

  test("a torn final line is ignored with a warning, and the file is unchanged", async () => {
    const path = join(FIXTURES, "torn", "attempts.a.jsonl");
    const before = await readFile(path, "utf8");
    const { entries, warnings } = await readFixture("torn");
    assert.equal(entries.length, 1);
    assert.deepEqual(warnings, [`${path}: ignoring a torn final line (18 bytes, no newline)`]);
    assert.equal(await readFile(path, "utf8"), before);
  });

  test("a corrupt middle line stops, naming the file and line", async () => {
    const path = join(FIXTURES, "corrupt", "attempts.a.jsonl");
    await assert.rejects(readLedger({ dir: join(FIXTURES, "corrupt"), warn: () => {} }), {
      name: "StopError",
      message: `${path}:2: invalid ledger record: not valid JSON`,
    });
  });

  test("two hosts' records add up, in time order", async () => {
    const { entries } = await readFixture("two-hosts");
    assert.deepEqual(
      entries.map((e) => e.record.id),
      ["a.1", "a.2", "b.1", "b.2", "b.3"],
    );
  });

  test("the same records in two files count once", async () => {
    const { entries, hosts } = await readFixture("duplicate");
    assert.deepEqual(
      entries.map((e) => [e.record.type, e.record.id, e.host]),
      [
        ["reserve", "r.1", "a"],
        ["outcome", "r.1", "a"],
      ],
    );
    assert.deepEqual(
      hosts.map((h) => h.host),
      ["a", "backup"],
    );
  });

  test("records with the same time are ordered by host name", async () => {
    const { entries } = await readFixture("same-at");
    assert.deepEqual(
      entries.map((e) => e.host),
      ["a", "b"],
    );
  });

  test("an odd file name is read, with a warning naming it", async () => {
    const { entries, warnings, dir } = await readFixture("conflicted");
    assert.deepEqual(
      entries.map((e) => e.record.id),
      ["s.1"],
    );
    assert.deepEqual(warnings, [
      `${join(dir, "attempts.studio (conflicted copy 2026-11-15).jsonl")}: reading a file whose name isn't attempts.<host>.jsonl`,
    ]);
  });

  test("a missing directory reads as null", async () => {
    assert.equal(await readLedger({ dir: join(await tempDir(), "nope"), warn: () => {} }), null);
  });
});

describe("ledger files: appending", () => {
  test("append writes one whole line, leaving earlier lines and other files alone", async () => {
    const dir = await tempDir();
    const mine = join(dir, "attempts.a.jsonl");
    const theirs = join(dir, "attempts.b.jsonl");
    const first = jsonl([reserveRec({ id: "r.1", at: "2026-11-01T10:00:00.000Z" })]);
    const other = jsonl([reserveRec({ id: "b.1", at: "2026-11-01T11:00:00.000Z", host: "b" })]);
    await put({ path: mine, text: first });
    await put({ path: theirs, text: other });

    await appendReserve({ path: mine, now: "2026-11-02T10:00:00.000Z", id: "r.2" });

    const text = await readFile(mine, "utf8");
    assert.ok(text.startsWith(first));
    assert.ok(text.endsWith("\n"));
    assert.equal(
      text.slice(first.length),
      jsonl([reserveRec({ id: "r.2", at: "2026-11-02T10:00:00.000Z" })]),
    );
    assert.equal(await readFile(theirs, "utf8"), other);
  });

  test("append after a torn final line removes the fragment, with a warning", async () => {
    const dir = await tempDir();
    const path = join(dir, "attempts.a.jsonl");
    await put({
      path,
      text: `${jsonl([reserveRec({ id: "r.1", at: "2026-11-01T10:00:00.000Z" })])}{"v":1,"ty`,
    });
    /** @type {string[]} */
    const warnings = [];

    await appendReserve({
      path,
      now: "2026-11-02T10:00:00.000Z",
      id: "r.2",
      warn: (m) => warnings.push(m),
    });

    assert.deepEqual(warnings, [`${path}: removing a torn final line (10 bytes, no newline)`]);
    const read = await readLedger({ dir, warn: () => assert.fail("no warning expected") });
    assert.deepEqual(
      read?.entries.map((e) => e.record.id),
      ["r.1", "r.2"],
    );
  });

  test("a clock stepped back doesn't write an earlier time", async () => {
    const dir = await tempDir();
    const path = join(dir, "attempts.a.jsonl");
    await put({ path, text: jsonl([reserveRec({ id: "r.1", at: "2026-11-05T10:00:00.000Z" })]) });

    const record = await appendReserve({ path, now: "2026-11-01T10:00:00.000Z", id: "r.2" });

    assert.equal(record.at, "2026-11-05T10:00:00.000Z");
  });

  test("append refuses a line holding the key, writing nothing", async () => {
    const dir = await tempDir();
    const path = join(dir, "attempts.a.jsonl");
    await put({ path, text: "" });

    await assert.rejects(
      appendRecord({
        path,
        now: "2026-11-01T10:00:00.000Z",
        build: (at) => ({
          v: 1,
          type: "block",
          id: "r.b1",
          at,
          call: "listing",
          detail: { k: "sekrit-1" },
        }),
        key: "sekrit-1",
        keyEnv: "USPTO_API_KEY",
        warn: () => {},
      }),
      { message: "ledger: refused to write a record that contains the value of USPTO_API_KEY" },
    );
    assert.equal(await readFile(path, "utf8"), "");
  });

  test("append refuses a signed URL in detail, writing nothing", async () => {
    const dir = await tempDir();
    const path = join(dir, "attempts.a.jsonl");
    await put({ path, text: "" });

    await assert.rejects(
      appendRecord({
        path,
        now: "2026-11-01T10:00:00.000Z",
        build: (at) => ({
          v: 1,
          type: "block",
          id: "r.b1",
          at,
          call: "listing",
          detail: { location: "https://data.uspto.gov/files/x.zip?Expires=1&Signature=abc" },
        }),
        keyEnv: "USPTO_API_KEY",
        warn: () => {},
      }),
      { message: "ledger: refused to write a record that contains a URL query string" },
    );
    assert.equal(await readFile(path, "utf8"), "");
  });

  test("append stops at a bad line anywhere in the file, writing nothing", async () => {
    const dir = await tempDir();
    const path = join(dir, "attempts.a.jsonl");
    const text = `${jsonl([reserveRec({ id: "r.1", at: "2026-11-01T10:00:00.000Z" })])}not json\n${jsonl([reserveRec({ id: "r.2", at: "2026-11-01T11:00:00.000Z" })])}`;
    await put({ path, text });

    await assert.rejects(appendReserve({ path, now: "2026-11-02T10:00:00.000Z", id: "r.3" }), {
      name: "StopError",
      message: `${path}:2: invalid ledger record: not valid JSON`,
    });
    assert.equal(await readFile(path, "utf8"), text);
  });
});

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";

import { checkFull, checkStructure } from "../lib/zip.mjs";
import { tempDir } from "./helpers.mjs";
import { zipBytes } from "./zips.mjs";

const TEXT = "hello patent ".repeat(200);

/**
 * @param {string | Buffer | Uint8Array} bytes
 * @returns {Promise<string>} the path of a new file holding `bytes`
 */
const fileOf = async (bytes) => {
  const path = join(await tempDir(), "x.zip");
  await writeFile(path, bytes);
  return path;
};

const stored = () => zipBytes({ entries: [{ name: "a.txt", data: "hello" }] });
const deflated = () => zipBytes({ entries: [{ name: "a.txt", data: TEXT, method: 8 }] });
const zip64 = () => zipBytes({ entries: [{ name: "a.txt", data: TEXT, method: 8 }], zip64: true });
const multi = () =>
  zipBytes({
    entries: [
      { name: "a.txt", data: "hello" },
      { name: "b.txt", data: TEXT, method: 8 },
      { name: "empty.txt", data: "" },
    ],
  });

describe("zipBytes", () => {
  test("a stored zip starts with a local header and ends with an end record", async () => {
    const bytes = await stored();

    assert.deepEqual([...bytes.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
    assert.equal(bytes.readUInt32LE(bytes.length - 22), 0x06054b50);
    assert.equal(bytes.readUInt16LE(bytes.length - 2), 0);
  });
});
describe("checkStructure", () => {
  test("passes good stored, deflate, and Zip64 zips", async () => {
    for (const make of [stored, deflated, zip64, multi]) {
      assert.deepEqual(await checkStructure({ path: await fileOf(await make()) }), { ok: true });
    }
  });

  test("fails a truncated zip", async () => {
    const bytes = await deflated();
    const path = await fileOf(bytes.subarray(0, bytes.length - 30));

    assert.deepEqual(await checkStructure({ path }), {
      ok: false,
      reason: "zip",
      detail: "no end of central directory record",
    });
  });

  test("fails an HTML file", async () => {
    const path = await fileOf("<!DOCTYPE html><html><body>Too many requests</body></html>");

    assert.deepEqual(await checkStructure({ path }), {
      ok: false,
      reason: "zip",
      detail: "no end of central directory record",
    });
  });

  test("fails an empty file", async () => {
    assert.deepEqual(await checkStructure({ path: await fileOf("") }), {
      ok: false,
      reason: "zip",
      detail: "empty file",
    });
  });

  test("fails a central directory that points outside the file", async () => {
    const bytes = Buffer.from(await stored());
    bytes.writeUInt32LE(0x7fffffff, bytes.length - 6);

    assert.deepEqual(await checkStructure({ path: await fileOf(bytes) }), {
      ok: false,
      reason: "zip",
      detail: "central directory out of bounds",
    });
  });
});
describe("checkFull", () => {
  test("passes good stored, deflate, Zip64, and multi-entry zips", async () => {
    for (const make of [stored, deflated, zip64, multi]) {
      assert.deepEqual(await checkFull({ path: await fileOf(await make()) }), { ok: true });
    }
  });

  test("fails a bad CRC", async () => {
    const bytes = await zipBytes({ entries: [{ name: "a.txt", data: "hello", crc: 123 }] });

    assert.deepEqual(await checkFull({ path: await fileOf(bytes) }), {
      ok: false,
      reason: "zip",
      detail: "bad CRC in a.txt",
    });
  });

  test("fails corrupt deflate data", async () => {
    const bytes = Buffer.from(await deflated());
    bytes.fill(0xff, 35, 45);

    assert.deepEqual(await checkFull({ path: await fileOf(bytes) }), {
      ok: false,
      reason: "zip",
      detail: "corrupt deflate data in a.txt",
    });
  });

  test("fails an unsupported method with zip-method", async () => {
    const bytes = await zipBytes({ entries: [{ name: "a.txt", data: "hello", method: 9 }] });

    assert.deepEqual(await checkFull({ path: await fileOf(bytes) }), {
      ok: false,
      reason: "zip-method",
      detail: "unsupported method 9 in a.txt",
    });
  });

  test("runs the structure check first", async () => {
    assert.deepEqual(await checkFull({ path: await fileOf("") }), {
      ok: false,
      reason: "zip",
      detail: "empty file",
    });
  });
});

describe("checkFull: abort", () => {
  test("an aborted signal ends it with the abort reason", async () => {
    const path = await fileOf(await deflated());

    await assert.rejects(checkFull({ path, signal: AbortSignal.abort() }), { name: "AbortError" });
  });

  test("an abort while inflating a large entry ends it with the abort reason", async () => {
    const data = Buffer.alloc(64 * 1024 * 1024);
    const path = await fileOf(await zipBytes({ entries: [{ name: "big.xml", data, method: 8 }] }));
    const controller = new AbortController();

    const check = checkFull({ path, signal: controller.signal });
    setImmediate(() => controller.abort());

    await assert.rejects(check, { name: "AbortError" });
  });
});

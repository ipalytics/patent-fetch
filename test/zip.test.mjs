import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { checkFull, checkStructure } from "../lib/zip.mjs";
import { failingStream, stuckStream, tempDir } from "./helpers.mjs";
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
  test("an aborted signal ends it with the reason", async () => {
    const path = await fileOf(await stored());

    await assert.rejects(
      checkStructure({ path, signal: AbortSignal.abort(new Error("stopped")) }),
      { message: "stopped" },
    );
  });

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

describe("checkFull: stall", () => {
  /** @type {import("../lib/stall.mjs").OpenStream} The range in 8 chunks, 50 ms apart. */
  const slow = ({ path, start = 0, end = Infinity }) =>
    Readable.from(
      (async function* () {
        const bytes = (await readFile(path)).subarray(start, end + 1);
        const step = Math.ceil(bytes.length / 8);
        for (let at = 0; at < bytes.length; at += step) {
          await delay(50);
          yield bytes.subarray(at, at + step);
        }
      })(),
    );

  test("a stream that never reads rejects as a stall", async () => {
    const path = await fileOf(await deflated());
    const started = performance.now();

    await assert.rejects(checkFull({ path, stallMs: 50, openStream: stuckStream }), {
      name: "StallError",
      message: "zip check stalled, with no data read for 0.05s",
    });
    assert.ok(performance.now() - started < 1000);
  });

  test("an abort ends a stream that never reads", async () => {
    const path = await fileOf(await deflated());
    const controller = new AbortController();
    const started = performance.now();

    const check = checkFull({ path, signal: controller.signal, openStream: stuckStream });
    setTimeout(() => controller.abort(), 20);

    await assert.rejects(check, { name: "AbortError" });
    assert.ok(performance.now() - started < 1000);
  });

  test("a slow but moving read passes, taking longer than the stall time in all", async () => {
    const path = await fileOf(await zipBytes({ entries: [{ name: "a.txt", data: TEXT }] }));

    assert.deepEqual(await checkFull({ path, stallMs: 250, openStream: slow }), { ok: true });
  });
});

describe("checkFull: read errors", () => {
  for (const [kind, make] of Object.entries({ stored, deflated })) {
    test(`a read error in a ${kind} entry is thrown, not reported as damage`, async () => {
      const path = await fileOf(await make());

      await assert.rejects(checkFull({ path, openStream: failingStream }), {
        code: "EIO",
        message: "EIO: i/o error, read",
      });
    });
  }

  test("a read error is thrown with a stall timer running too", async () => {
    const path = await fileOf(await deflated());

    await assert.rejects(checkFull({ path, stallMs: 1000, openStream: failingStream }), {
      code: "EIO",
    });
  });
});

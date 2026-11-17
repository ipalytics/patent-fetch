// Zip checks that need no unzip tool: `checkStructure` for a held file's cheap probe, and
// `checkFull` to inflate every entry and compare CRC-32 and size with the central directory. Both
// use positioned reads, since real files can be gigabytes.

import { createReadStream } from "node:fs";
import { open, stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { crc32, createInflateRaw } from "node:zlib";

import { stallWatch } from "./stall.mjs";

/** @typedef {import("node:stream").Readable} Readable */
/** @typedef {import("node:stream").Duplex} Duplex */

/**
 * Opens a byte range of a file for reading, inclusive, like `createReadStream`.
 *
 * @typedef {(path: string, range: { start: number, end: number }) => Readable} OpenStream
 */

/** A zip check that read nothing for `stallMs`. It says nothing about the file itself. */
export class ZipStallError extends Error {
  /** @param {number} stallMs */
  constructor(stallMs) {
    super(`zip check stalled, with no data read for ${stallMs / 1000}s`);
    this.name = "ZipStallError";
    this.stallMs = stallMs;
  }
}

/**
 * `reason` is `zip` for a damaged zip and `zip-method` for an entry we can't check (an unsupported
 * method, or encryption).
 *
 * @typedef {{ ok: true } | { ok: false, reason: "zip" | "zip-method", detail: string }} ZipCheck
 */

/**
 * @typedef {object} Entry
 * @property {string} name
 * @property {number} flags
 * @property {number} method
 * @property {number} crc
 * @property {number} compressedSize
 * @property {number} size
 * @property {number} offset local header offset
 */

const EOCD_SIG = 0x06054b50;
const EOCD_LEN = 22;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_LOCATOR_LEN = 20;
const ZIP64_EOCD_SIG = 0x06064b50;
const ZIP64_EOCD_LEN = 56;
const CENTRAL_SIG = 0x02014b50;
const CENTRAL_LEN = 46;
const LOCAL_SIG = 0x04034b50;
const LOCAL_LEN = 30;
const MAX_COMMENT = 0xffff;
const MAX16 = 0xffff;
const MAX32 = 0xffffffff;

/** A failed check, thrown inside this module and returned as a `ZipCheck` by the exports. */
class ZipFailure extends Error {
  /**
   * @param {{ reason: "zip" | "zip-method", detail: string }} opts
   */
  constructor({ reason, detail }) {
    super(detail);
    this.reason = reason;
    this.detail = detail;
  }
}

/** @param {string} detail */
const damaged = (detail) => new ZipFailure({ reason: "zip", detail });

/**
 * @param {{ handle: import("node:fs/promises").FileHandle, position: number, length: number, detail: string }} opts
 * @returns {Promise<Buffer>} exactly `length` bytes
 * @throws {ZipFailure} `detail` when the file ends early
 */
const readAt = async ({ handle, position, length, detail }) => {
  const { bytesRead, buffer } = await handle.read(Buffer.alloc(length), 0, length, position);

  if (bytesRead < length) {
    throw damaged(detail);
  }

  return buffer;
};

/**
 * @param {Buffer} buf
 * @param {number} at
 * @returns {number} the 8-byte little-endian value at `at`
 */
const u64 = (buf, at) => Number(buf.readBigUInt64LE(at));

/**
 * The entries and where the central directory starts, from the end of the file.
 *
 * @param {{ path: string }} opts
 * @returns {Promise<{ entries: Entry[], limit: number }>} `limit` is the central directory offset
 * @throws {ZipFailure} when the structure is damaged
 */
const readEntries = async ({ path }) => {
  const { size } = await stat(path);

  if (size === 0) {
    throw damaged("empty file");
  }

  const handle = await open(path, "r");

  try {
    const tailLength = Math.min(size, EOCD_LEN + MAX_COMMENT);
    const tailStart = size - tailLength;
    const tail = await readAt({
      handle,
      position: tailStart,
      length: tailLength,
      detail: "no end of central directory record",
    });
    const eocdAt = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));

    if (eocdAt < 0 || eocdAt + EOCD_LEN > tail.length || tail.readUInt32LE(eocdAt) !== EOCD_SIG) {
      throw damaged("no end of central directory record");
    }

    const eocdOffset = tailStart + eocdAt;
    let count = tail.readUInt16LE(eocdAt + 10);
    let directorySize = tail.readUInt32LE(eocdAt + 12);
    let directoryOffset = tail.readUInt32LE(eocdAt + 16);

    if (count === MAX16 || directorySize === MAX32 || directoryOffset === MAX32) {
      const detail = "bad Zip64 end of central directory record";
      const locator = await readAt({
        handle,
        position: eocdOffset - ZIP64_LOCATOR_LEN,
        length: ZIP64_LOCATOR_LEN,
        detail,
      }).catch(() => Buffer.alloc(0));

      if (locator.length === 0 || locator.readUInt32LE(0) !== ZIP64_LOCATOR_SIG) {
        throw damaged(detail);
      }

      const recordOffset = u64(locator, 8);
      const record = await readAt({
        handle,
        position: recordOffset,
        length: ZIP64_EOCD_LEN,
        detail,
      });

      if (record.readUInt32LE(0) !== ZIP64_EOCD_SIG) {
        throw damaged(detail);
      }

      count = u64(record, 32);
      directorySize = u64(record, 40);
      directoryOffset = u64(record, 48);
    }

    if (directoryOffset + directorySize > eocdOffset) {
      throw damaged("central directory out of bounds");
    }

    const directory = await readAt({
      handle,
      position: directoryOffset,
      length: directorySize,
      detail: "central directory out of bounds",
    });

    return {
      entries: parseDirectory({ directory, count, limit: directoryOffset }),
      limit: directoryOffset,
    };
  } finally {
    await handle.close();
  }
};

/**
 * @param {{ directory: Buffer, count: number, limit: number }} opts `limit` is where entry data must
 *   end by
 * @returns {Entry[]}
 * @throws {ZipFailure} when an entry is malformed or doesn't fit before `limit`
 */
const parseDirectory = ({ directory, count, limit }) => {
  /** @type {Entry[]} */
  const entries = [];
  let at = 0;

  for (let i = 0; i < count; i++) {
    if (at + CENTRAL_LEN > directory.length || directory.readUInt32LE(at) !== CENTRAL_SIG) {
      throw damaged("bad central directory entry");
    }

    const nameLength = directory.readUInt16LE(at + 28);
    const extraLength = directory.readUInt16LE(at + 30);
    const commentLength = directory.readUInt16LE(at + 32);
    const next = at + CENTRAL_LEN + nameLength + extraLength + commentLength;

    if (next > directory.length) {
      throw damaged("bad central directory entry");
    }

    const extraAt = at + CENTRAL_LEN + nameLength;
    const entry = {
      name: directory.toString("utf8", at + CENTRAL_LEN, extraAt),
      flags: directory.readUInt16LE(at + 8),
      method: directory.readUInt16LE(at + 10),
      crc: directory.readUInt32LE(at + 16),
      compressedSize: directory.readUInt32LE(at + 20),
      size: directory.readUInt32LE(at + 24),
      offset: directory.readUInt32LE(at + 42),
    };

    applyZip64({ entry, extra: directory.subarray(extraAt, extraAt + extraLength) });

    if (entry.offset + LOCAL_LEN + entry.compressedSize > limit) {
      throw damaged("entry out of bounds");
    }

    entries.push(entry);
    at = next;
  }

  return entries;
};

/**
 * Replace the fields that are 0xFFFFFFFF with the Zip64 extra field's values, which come in the
 * order uncompressed size, compressed size, offset, only for those fields.
 *
 * @param {{ entry: Entry, extra: Buffer }} opts
 * @throws {ZipFailure} when the extra field is missing or short
 */
const applyZip64 = ({ entry, extra }) => {
  const wanted = /** @type {const} */ (["size", "compressedSize", "offset"]).filter(
    (key) => entry[key] === MAX32,
  );

  if (wanted.length === 0) {
    return;
  }

  let at = 0;

  while (at + 4 <= extra.length) {
    const id = extra.readUInt16LE(at);
    const length = extra.readUInt16LE(at + 2);

    if (id === 1) {
      if (length < wanted.length * 8 || at + 4 + length > extra.length) {
        break;
      }

      wanted.forEach((key, i) => {
        entry[key] = u64(extra, at + 4 + i * 8);
      });

      return;
    }

    at += 4 + length;
  }

  throw damaged("bad central directory entry");
};

/**
 * Inflate one entry's data, and compare its CRC-32 and size with the central directory. Each
 * stream it makes goes to `track`, so a stalled check can destroy them, and each chunk read calls
 * `touch`.
 *
 * @param {{
 *   path: string,
 *   entry: Entry,
 *   limit: number,
 *   signal?: AbortSignal,
 *   openStream: OpenStream,
 *   track: (stream: Readable | Duplex) => void,
 *   touch: () => void,
 * }} opts
 * @throws {ZipFailure}
 * @throws {Error} the abort reason when `signal` aborts
 */
const checkEntry = async ({ path, entry, limit, signal, openStream, track, touch }) => {
  const { name, method, flags } = entry;

  if (flags & 1) {
    throw new ZipFailure({ reason: "zip-method", detail: `encrypted entry ${name}` });
  }

  if (method !== 0 && method !== 8) {
    throw new ZipFailure({
      reason: "zip-method",
      detail: `unsupported method ${method} in ${name}`,
    });
  }

  const handle = await open(path, "r");
  let start;

  try {
    const local = await readAt({
      handle,
      position: entry.offset,
      length: LOCAL_LEN,
      detail: `bad local header in ${name}`,
    });

    if (local.readUInt32LE(0) !== LOCAL_SIG) {
      throw damaged(`bad local header in ${name}`);
    }

    start = entry.offset + LOCAL_LEN + local.readUInt16LE(26) + local.readUInt16LE(28);
  } finally {
    await handle.close();
  }

  if (start + entry.compressedSize > limit) {
    throw damaged("entry out of bounds");
  }

  let crc = 0;
  let size = 0;

  if (entry.compressedSize > 0) {
    const source = openStream(path, { start, end: start + entry.compressedSize - 1 });
    track(source);
    /** @param {AsyncIterable<Buffer>} chunks */
    const sink = async (chunks) => {
      for await (const chunk of chunks) {
        touch();
        crc = crc32(chunk, crc);
        size += chunk.length;
      }
    };

    const opts = signal ? { signal } : {};
    try {
      if (method === 8) {
        const inflate = createInflateRaw();
        track(inflate);
        await pipeline(source, inflate, sink, opts);
      } else {
        await pipeline(source, sink, opts);
      }
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }

      throw damaged(`corrupt deflate data in ${name}`);
    }
  }

  if (size !== entry.size) {
    throw damaged(`size mismatch in ${name}`);
  }

  if (crc !== entry.crc) {
    throw damaged(`bad CRC in ${name}`);
  }
};

/**
 * @param {() => Promise<void>} run
 * @returns {Promise<ZipCheck>}
 */
const toCheck = async (run) => {
  try {
    await run();

    return { ok: true };
  } catch (err) {
    if (err instanceof ZipFailure) {
      return { ok: false, reason: err.reason, detail: err.detail };
    }

    throw err;
  }
};

/**
 * Cheap check of the zip's shape: the end of central directory record (and Zip64 records), the
 * central directory, and that every entry fits inside the file. Catches truncation and HTML.
 *
 * @param {{ path: string }} opts
 * @returns {Promise<ZipCheck>} a failure's `reason` is always `zip`
 */
export const checkStructure = ({ path }) => toCheck(() => readEntries({ path }).then(() => {}));

/**
 * `checkStructure`, then inflate each entry (stored or deflate) and compare its CRC-32 and size
 * with the central directory. Inflating a large file takes a while, so `signal` can end it, and
 * with `stallMs` the check gives up when it reads nothing for that long.
 *
 * Either way it settles at once, destroying its streams without waiting for them: a stream that
 * stops emitting events can leave `pipeline` pending even after its signal aborts.
 *
 * @param {{ path: string, signal?: AbortSignal, stallMs?: number, openStream?: OpenStream }} opts
 *   `openStream` is for tests
 * @returns {Promise<ZipCheck>} `zip-method` for an unsupported method or an encrypted entry
 * @throws {ZipStallError} when `stallMs` passes with nothing read
 * @throws {Error} the abort reason when `signal` aborts
 */
export const checkFull = async ({ path, signal, stallMs, openStream = createReadStream }) => {
  signal?.throwIfAborted();

  const watch = stallMs === undefined ? null : stallWatch({ signal, stallMs });
  const ends = watch?.signal ?? signal;
  const touch = () => watch?.touch();
  /** @type {Set<Readable | Duplex>} */
  const streams = new Set();
  /** @param {Readable | Duplex} stream */
  const track = (stream) => {
    streams.add(stream);
  };

  const work = toCheck(async () => {
    touch();
    const { entries, limit } = await readEntries({ path });

    for (const entry of entries) {
      ends?.throwIfAborted();
      touch();
      await checkEntry({ path, entry, limit, signal: ends, openStream, track, touch });
    }
  });

  if (!ends) {
    return work;
  }

  /** @type {() => void} */
  let unlisten = () => {};
  /** @type {Promise<never>} */
  const ended = new Promise((_, reject) => {
    const onAbort = () => {
      for (const stream of streams) {
        stream.destroy();
      }
      reject(watch?.stalled() ? new ZipStallError(watch.stallMs) : ends.reason);
    };
    ends.addEventListener("abort", onAbort, { once: true });
    unlisten = () => ends.removeEventListener("abort", onAbort);
  });
  // The loser of the race settles later, or never; either way nothing waits on it.
  work.catch(() => {});

  try {
    return await Promise.race([work, ended]);
  } finally {
    unlisten();
    watch?.stop();
  }
};

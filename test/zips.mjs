// Writes small zips in memory, for tests. Not a test file, so `node --test` doesn't run it on its own.
//
// Recipes for the broken ones:
// - truncated copy: `bytes.subarray(0, n)`
// - bad CRC: give an entry a `crc` that isn't the CRC-32 of its `data`
// - unsupported method: `method: 9` (the bytes are stored as they are, labeled method 9)

import { crc32, deflateRaw } from "node:zlib";
import { promisify } from "node:util";

const deflate = promisify(deflateRaw);

/**
 * @typedef {object} ZipEntry
 * @property {string} name
 * @property {string | Buffer} data
 * @property {0 | 8 | 9} [method] 0 stored (default), 8 deflate, 9 stored bytes labeled method 9
 * @property {number} [crc] written instead of the real CRC-32 of `data`
 */

/**
 * @param {number} bytes 2, 4, or 8
 * @param {number | bigint} value
 * @returns {Buffer} `value` as little-endian
 */
const le = (bytes, value) => {
  const buf = Buffer.alloc(bytes);

  if (bytes === 8) {
    buf.writeBigUInt64LE(BigInt(value));
  } else {
    buf.writeUIntLE(Number(value), 0, bytes);
  }

  return buf;
};

/**
 * @param {{ entries: ZipEntry[], zip64?: boolean }} opts `zip64` writes Zip64 extra fields, a Zip64
 *   end record, and a locator, with the 32-bit fields set to their maximums, even for small data
 * @returns {Promise<Buffer>}
 */
export const zipBytes = async ({ entries, zip64 = false }) => {
  const max = 0xffffffff;
  /** @type {Buffer[]} */
  const body = [];
  /** @type {Buffer[]} */
  const central = [];
  let offset = 0;

  for (const { name, data, method = 0, crc } of entries) {
    const raw = Buffer.from(data);
    const packed = method === 8 ? await deflate(raw) : raw;
    const nameBytes = Buffer.from(name);
    const sum = crc ?? crc32(raw);

    const local = Buffer.concat([
      le(4, 0x04034b50),
      le(2, 20),
      le(2, 0),
      le(2, method),
      le(2, 0),
      le(2, 0x21),
      le(4, sum),
      le(4, packed.length),
      le(4, raw.length),
      le(2, nameBytes.length),
      le(2, 0),
      nameBytes,
    ]);
    const extra = zip64
      ? Buffer.concat([le(2, 1), le(2, 24), le(8, raw.length), le(8, packed.length), le(8, offset)])
      : Buffer.alloc(0);

    central.push(
      Buffer.concat([
        le(4, 0x02014b50),
        le(2, 20),
        le(2, 20),
        le(2, 0),
        le(2, method),
        le(2, 0),
        le(2, 0x21),
        le(4, sum),
        le(4, zip64 ? max : packed.length),
        le(4, zip64 ? max : raw.length),
        le(2, nameBytes.length),
        le(2, extra.length),
        le(2, 0),
        le(2, 0),
        le(2, 0),
        le(4, 0),
        le(4, zip64 ? max : offset),
        nameBytes,
        extra,
      ]),
    );
    body.push(local, packed);
    offset += local.length + packed.length;
  }

  const directory = Buffer.concat(central);
  const count = entries.length;
  const tail = zip64
    ? [
        le(4, 0x06064b50),
        le(8, 44),
        le(2, 45),
        le(2, 45),
        le(4, 0),
        le(4, 0),
        le(8, count),
        le(8, count),
        le(8, directory.length),
        le(8, offset),
        le(4, 0x07064b50),
        le(4, 0),
        le(8, offset + directory.length),
        le(4, 1),
      ]
    : [];
  const end = Buffer.concat([
    le(4, 0x06054b50),
    le(2, 0),
    le(2, 0),
    le(2, zip64 ? 0xffff : count),
    le(2, zip64 ? 0xffff : count),
    le(4, zip64 ? max : directory.length),
    le(4, zip64 ? max : offset),
    le(2, 0),
  ]);

  return Buffer.concat([...body, directory, ...tail, end]);
};

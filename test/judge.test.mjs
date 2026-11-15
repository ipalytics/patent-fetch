import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { judge, needsListing } from "../lib/store/judge.mjs";

/** @typedef {import("../lib/store/disk.mjs").Probe} Probe */

/** @type {import("../lib/store/record.mjs").FileRecord} */
const RECORD = {
  v: 1,
  path: "PTGRXML/2024/ipg240102.zip",
  filesize: 100,
  sha256: "a".repeat(64),
  lastmodified: "2024-01-02 00:15:04",
  verifiedat: "2024-01-02T10:00:00.000Z",
  arrived: "api",
};
const LISTING = { fileSize: 100, lastModified: "2024-01-02 00:15:04" };
const OK = /** @type {const} */ ({ ok: true });
const BAD_ZIP = /** @type {const} */ ({
  ok: false,
  reason: "zip",
  detail: "no end of central directory record",
});

/** @type {Probe} */
const MISSING = { present: false, size: null, record: null, recordError: null, structure: null };
/** @type {Probe} */
const HELD = { present: true, size: 100, record: RECORD, recordError: null, structure: OK };
/** @type {Probe} */
const UNRECORDED = { present: true, size: 100, record: null, recordError: null, structure: OK };

/** @type {[string, Parameters<typeof judge>[0], ReturnType<typeof judge>][]} */
const CASES = [
  ["held and intact", { probe: HELD }, { state: "held" }],
  ["held, listing agrees", { probe: HELD, listing: LISTING }, { state: "held" }],
  [
    "held, truncated",
    { probe: { ...HELD, size: 60 } },
    { state: "bad", reason: "size", detail: "60 bytes, record says 100" },
  ],
  [
    "held, central directory damaged",
    { probe: { ...HELD, structure: BAD_ZIP } },
    { state: "bad", reason: "zip", detail: "no end of central directory record" },
  ],
  [
    "held, unreadable record",
    { probe: { ...UNRECORDED, recordError: "invalid JSON" } },
    { state: "bad", reason: "record", detail: "invalid JSON" },
  ],
  [
    "held, listing size changed",
    { probe: HELD, listing: { ...LISTING, fileSize: 120 } },
    { state: "bad", reason: "changed", detail: "listing size 120, record says 100" },
  ],
  [
    "held, listing date changed",
    { probe: HELD, listing: { ...LISTING, lastModified: "2025-06-01 00:00:00" } },
    {
      state: "bad",
      reason: "changed",
      detail: "listing date 2025-06-01 00:00:00, record says 2024-01-02 00:15:04",
    },
  ],
  ["no record, passes", { probe: UNRECORDED, listing: LISTING, check: OK }, { state: "adoptable" }],
  [
    "no record, wrong size",
    { probe: { ...UNRECORDED, size: 99 }, listing: LISTING },
    { state: "bad", reason: "size", detail: "99 bytes, listing says 100" },
  ],
  [
    "no record, fails the zip test",
    {
      probe: UNRECORDED,
      listing: LISTING,
      check: { ok: false, reason: "zip", detail: "bad CRC in a" },
    },
    { state: "bad", reason: "zip", detail: "bad CRC in a" },
  ],
  [
    "no record, unsupported method",
    {
      probe: UNRECORDED,
      listing: LISTING,
      check: { ok: false, reason: "zip-method", detail: "unsupported method 9 in a" },
    },
    { state: "bad", reason: "zip-method", detail: "unsupported method 9 in a" },
  ],
  ["missing", { probe: MISSING }, { state: "missing" }],
  ["missing, orphan record", { probe: MISSING, listing: LISTING }, { state: "missing" }],
];

describe("judge", () => {
  for (const [name, input, expected] of CASES) {
    test(name, () => {
      assert.deepEqual(judge(input), expected);
    });
  }

  test("needs the listing and check for a file with no record", () => {
    assert.throws(() => judge({ probe: UNRECORDED }), /needs its listing entry/);
    assert.throws(() => judge({ probe: UNRECORDED, listing: LISTING }), /needs its full zip check/);
  });
});
describe("needsListing", () => {
  test("is true only for a file with no record and no broken record", () => {
    assert.equal(needsListing(HELD), false);
    assert.equal(needsListing({ ...UNRECORDED, recordError: "invalid JSON" }), false);
    assert.equal(needsListing(UNRECORDED), true);
    assert.equal(needsListing(MISSING), true);
  });
});

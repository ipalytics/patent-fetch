import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  addDays,
  compactTimestamp,
  dayOfYear,
  isTimestamp,
  nextResetAfter,
  parseBound,
  parseDuration,
  resetWeek,
  secondTimestamp,
  weekday,
  yearWindowStart,
} from "../lib/dates.mjs";
import { UsageError } from "../lib/errors.mjs";

/** @param {string} value */
const from = (value) => parseBound({ value, flag: "--from", bound: "from" });
/** @param {string} value */
const to = (value) => parseBound({ value, flag: "--to", bound: "to" });

describe("dates: parseBound", () => {
  test("year bounds", () => {
    assert.equal(from("2024"), "2024-01-01");
    assert.equal(to("2024"), "2024-12-31");
  });

  test("month bounds", () => {
    assert.equal(from("2024-03"), "2024-03-01");
    assert.equal(to("2024-06"), "2024-06-30");
  });

  test("leap February ends on the 29th", () => {
    assert.equal(to("2024-02"), "2024-02-29");
    assert.equal(to("2023-02"), "2023-02-28");
  });

  test("day bounds are the day itself", () => {
    assert.equal(from("2024-02-29"), "2024-02-29");
    assert.equal(to("2024-02-29"), "2024-02-29");
  });

  test("years below 0100 stay as given", () => {
    assert.equal(from("0099"), "0099-01-01");
    assert.equal(to("0099"), "0099-12-31");
    assert.equal(to("0004-02"), "0004-02-29");
    assert.equal(to("0001-02"), "0001-02-28");
    assert.equal(dayOfYear("0099-12-31"), 365);
  });

  test("invalid dates throw UsageError naming the flag", () => {
    for (const value of ["2024-13", "2024-02-30", "2023-02-29", "2024-00", "24", "2024-1", "x"]) {
      assert.throws(() => from(value), { name: "UsageError", message: /^--from: / });
    }
    assert.throws(() => to("2024-13"), UsageError);
  });
});

describe("dates: day math", () => {
  test("addDays crosses month and year ends", () => {
    assert.equal(addDays({ date: "2024-02-27", days: 7 }), "2024-03-05");
    assert.equal(addDays({ date: "2024-12-31", days: 1 }), "2025-01-01");
  });

  test("weekday", () => {
    assert.equal(weekday("2024-01-02"), 2);
    assert.equal(weekday("2001-03-15"), 4);
  });

  test("dayOfYear", () => {
    assert.equal(dayOfYear("2024-01-01"), 1);
    assert.equal(dayOfYear("1996-12-31"), 366);
    assert.equal(dayOfYear("2025-12-31"), 365);
  });
});

describe("dates: count window and weekly reset", () => {
  test("yearWindowStart mid-year is 365 days back", () => {
    assert.equal(yearWindowStart("2026-07-01T12:00:00.000Z"), "2025-07-01T12:00:00.000Z");
  });

  test("yearWindowStart on Dec 31 of a leap year is Jan 1", () => {
    assert.equal(yearWindowStart("2028-12-31T12:00:00.000Z"), "2028-01-01T00:00:00.000Z");
  });

  test("yearWindowStart on Dec 31 of a common year is 365 days back", () => {
    assert.equal(yearWindowStart("2026-12-31T12:00:00.000Z"), "2025-12-31T12:00:00.000Z");
  });

  test("nextResetAfter is the first Sunday 00:00 UTC strictly after", () => {
    // 2026-11-14 is a Saturday.
    assert.equal(nextResetAfter("2026-11-14T23:00:00.000Z"), "2026-11-15T00:00:00.000Z");
    assert.equal(nextResetAfter("2026-11-11T10:00:00.000Z"), "2026-11-15T00:00:00.000Z");
    assert.equal(nextResetAfter("2026-11-15T00:00:00.000Z"), "2026-11-22T00:00:00.000Z");
    assert.equal(nextResetAfter("2026-12-30T00:00:00.000Z"), "2027-01-03T00:00:00.000Z");
  });

  test("resetWeek is the Sunday that starts the week", () => {
    assert.equal(resetWeek("2026-11-14T23:59:59.999Z"), "2026-11-08");
    assert.equal(resetWeek("2026-11-15T00:00:00.000Z"), "2026-11-15");
  });
});

describe("dates: timestamps and durations", () => {
  test("isTimestamp", () => {
    assert.equal(isTimestamp("2026-11-15T09:30:12.310Z"), true);
    assert.equal(isTimestamp("2024-02-29T00:00:00.000Z"), true);
    for (const value of [
      "2026-11-15T10:30:12.310+01:00",
      "2026-11-15T09:30:12Z",
      "2026-02-30T00:00:00.000Z",
      "2026-11-15T24:00:00.000Z",
      "",
      undefined,
    ]) {
      assert.equal(isTimestamp(value), false, String(value));
    }
  });

  test("secondTimestamp cuts the milliseconds", () => {
    assert.equal(secondTimestamp("2026-11-17T21:48:40.123Z"), "2026-11-17T21:48:40Z");
  });

  test("compactTimestamp", () => {
    assert.equal(compactTimestamp("2026-11-15T09:30:12.310Z"), "20261115T093012Z");
  });

  test("parseDuration", () => {
    assert.equal(parseDuration({ value: "90s", flag: "--wait-max" }), 90_000);
    assert.equal(parseDuration({ value: "30m", flag: "--wait-max" }), 1_800_000);
    assert.equal(parseDuration({ value: "2h", flag: "--wait-max" }), 7_200_000);
    assert.throws(() => parseDuration({ value: "30", flag: "--wait-max" }), {
      name: "UsageError",
      message: '--wait-max: invalid duration "30" (use a number and s, m, or h)',
    });
  });
});

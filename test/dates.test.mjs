import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays, dayOfYear, parseBound, weekday } from "../lib/dates.mjs";
import { UsageError } from "../lib/errors.mjs";

/** @param {string} value */
const from = (value) => parseBound({ value, flag: "--from", bound: "from" });
/** @param {string} value */
const to = (value) => parseBound({ value, flag: "--to", bound: "to" });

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

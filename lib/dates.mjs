// Dates are `YYYY-MM-DD` strings for UTC calendar days, so the local time zone never shifts them.

import { UsageError } from "./errors.mjs";

const DAY_MS = 86_400_000;
const BOUND_RE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

/** @param {number} ms */
const toDate = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * `Date.UTC`, minus its quirk of reading years 0-99 as 1900-1999.
 *
 * @param {{ year: number, month: number, day: number }} opts `month` is 1-12; `day` 0 is the last
 *   day of the month before
 */
const utcMs = ({ year, month, day }) => new Date(0).setUTCFullYear(year, month - 1, day);

/** @param {{ year: number, month: number }} opts `month` is 1-12 */
const daysInMonth = ({ year, month }) =>
  new Date(utcMs({ year, month: month + 1, day: 0 })).getUTCDate();

/**
 * Parse `YYYY`, `YYYY-MM`, or `YYYY-MM-DD` as the first (`from`) or last (`to`) day it covers.
 *
 * @param {{ value: string, flag: string, bound: "from" | "to" }} opts
 * @returns {string} `YYYY-MM-DD`
 * @throws {UsageError} naming `flag` when `value` isn't a valid date
 */
export const parseBound = ({ value, flag, bound }) => {
  const match = BOUND_RE.exec(value);
  const year = Number(match?.[1]);
  const month = match?.[2] ? Number(match[2]) : bound === "from" ? 1 : 12;
  const lastDay = daysInMonth({ year, month });
  const day = match?.[3] ? Number(match[3]) : bound === "from" ? 1 : lastDay;

  if (!match || month < 1 || month > 12 || day < 1 || day > lastDay) {
    throw new UsageError(`${flag}: invalid date "${value}" (use YYYY, YYYY-MM, or YYYY-MM-DD)`);
  }

  return toDate(utcMs({ year, month, day }));
};

/**
 * @param {{ date: string, days: number }} opts
 * @returns {string} `YYYY-MM-DD`
 */
export const addDays = ({ date, days }) => toDate(Date.parse(date) + days * DAY_MS);

/**
 * @param {string} date `YYYY-MM-DD`
 * @returns {number} 0 (Sunday) to 6 (Saturday)
 */
export const weekday = (date) => new Date(date).getUTCDay();

/**
 * @param {string} date `YYYY-MM-DD`
 * @returns {number} 1 to 366
 */
export const dayOfYear = (date) =>
  (Date.parse(date) - utcMs({ year: Number(date.slice(0, 4)), month: 1, day: 1 })) / DAY_MS + 1;

/** @returns {string} today's UTC date, `YYYY-MM-DD` */
export const todayUtc = () => toDate(Date.now());

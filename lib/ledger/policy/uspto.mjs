// Everything specific to USPTO's Open Data Portal (ODP). Counting, storage, lock, and host code
// reach these rules through `policyFor` and don't mention ODP.

import { nextResetAfter, resetWeek, yearWindowStart } from "../../dates.mjs";
import { manualLink } from "../link.mjs";

/** @type {import("../policy.mjs").Policy} */
export const uspto = {
  source: "uspto",
  // 20 downloads per file per year per key, less a margin for attempts ODP may count that we
  // never saw succeed.
  cap: 15,
  keyEnv: "USPTO_API_KEY",
  windowStart: yearWindowStart,
  // ODP's documented weekly reset is Sunday 00:00 UTC.
  resetAfter: nextResetAfter,
  resetWeek,
  isQuotaHit: (status) => status === 429,
  manualLink,
};

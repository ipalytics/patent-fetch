import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { assertNoSecrets, recordProblem } from "../lib/ledger/records.mjs";
import { outcomeRec, reserveRec } from "./helpers.mjs";

const AT = "2026-11-15T09:30:12.310Z";

describe("ledger records: validation", () => {
  test("valid records", () => {
    for (const record of [
      reserveRec({ id: "r.1", at: AT }),
      outcomeRec({ id: "r.1", at: AT }),
      outcomeRec({ id: "r.1", at: AT, result: "quota-429" }),
      outcomeRec({ id: "r.1", at: AT, result: "stalled" }),
      outcomeRec({ id: "r.1", at: AT, sent: false, result: "quota-cap" }),
      { v: 1, type: "block", id: "r.b1", at: AT, call: "listing", detail: { status: 429 } },
      { v: 1, type: "unblock", id: "r.u1", at: AT },
      {
        v: 1,
        type: "bad",
        id: "r.x1",
        at: AT,
        location: "s3://patents/raw",
        path: "uspto/ptgrxml/2024/ipg240102.zip",
        etag: '"e1"',
        reason: "sha256",
        detail: "copied sha256 a, record says b",
      },
    ]) {
      assert.equal(recordProblem(record), null, JSON.stringify(record));
    }
  });

  test("invalid records", () => {
    for (const [record, problem] of /** @type {const} */ ([
      [[], "not a JSON object"],
      [{ ...reserveRec({ id: "r.1", at: AT }), v: 2 }, "unknown version 2"],
      [{ ...reserveRec({ id: "", at: AT }) }, '"id" is required'],
      [{ ...reserveRec({ id: "r.1", at: AT }), type: "nope" }, 'unknown type "nope"'],
      [
        reserveRec({ id: "r.1", at: AT, file: "ipg240102.zip" }),
        '"file" must be <product>/<fileName>',
      ],
      [
        reserveRec({ id: "r.1", at: AT, path: "PTGRXML/2024/ipg240102.zip?Expires=1" }),
        '"path" must be a listing path, with no host or query string',
      ],
      [
        reserveRec({ id: "r.1", at: AT, path: "APPXML/2024/ipg240102.zip" }),
        '"path" must be the same product and file name as "file"',
      ],
      [
        outcomeRec({ id: "r.1", at: AT, sent: true, result: "quota-cap" }),
        '"result" "quota-cap" isn\'t valid for sent: true',
      ],
      [
        outcomeRec({ id: "r.1", at: AT, sent: false, result: "ok" }),
        '"result" "ok" isn\'t valid for sent: false',
      ],
      [{ v: 1, type: "block", id: "r.b1", at: AT }, '"call" is required'],
      [
        { v: 1, type: "bad", id: "r.x1", at: AT, location: "s3://patents/raw", reason: "size" },
        '"location", "path", "etag", "reason", and "detail" are required',
      ],
    ])) {
      assert.equal(recordProblem(record), problem);
    }
  });

  test("timestamps must be UTC with milliseconds and a real date", () => {
    assert.equal(
      recordProblem({ v: 1, type: "unblock", id: "u", at: "2026-11-15T09:30:12.310Z" }),
      null,
    );
    for (const at of [
      "2026-11-15T10:30:12.310+01:00",
      "2026-11-15T09:30:12Z",
      "2026-02-30T00:00:00.000Z",
      "2026-11-15 09:30:12.310Z",
      1_763_199_012_310,
    ]) {
      assert.equal(
        recordProblem({ v: 1, type: "unblock", id: "u", at }),
        `"at" ${JSON.stringify(at)} isn't a UTC YYYY-MM-DDTHH:mm:ss.sssZ time`,
      );
    }
  });
});

describe("ledger records: secrets guard", () => {
  test("the guard refuses a line holding the key, naming the variable only", () => {
    const line = '{"detail":{"headers":{"X-API-KEY":"fake-key-123"}}}';
    assert.throws(() => assertNoSecrets({ line, key: "fake-key-123", keyEnv: "USPTO_API_KEY" }), {
      message: "ledger: refused to write a record that contains the value of USPTO_API_KEY",
    });
    assert.doesNotThrow(() => assertNoSecrets({ line, key: "other", keyEnv: "USPTO_API_KEY" }));
    assert.doesNotThrow(() => assertNoSecrets({ line, key: undefined, keyEnv: "USPTO_API_KEY" }));
    assert.doesNotThrow(() => assertNoSecrets({ line, key: "", keyEnv: "USPTO_API_KEY" }));
  });

  test("the guard refuses a URL with a query string, anywhere in the line", () => {
    for (const line of [
      '{"detail":{"url":"https://data.uspto.gov/files/PTGRXML/2024/x.zip?Expires=1&Signature=abc"}}',
      '{"detail":{"redirects":[{"to":"https://example.com/a?X-Amz-Signature=abc"}]}}',
      '{"detail":{"location":"https://example.com/?a=1"}}',
    ]) {
      assert.throws(() => assertNoSecrets({ line, keyEnv: "USPTO_API_KEY" }), {
        message: "ledger: refused to write a record that contains a URL query string",
      });
    }
  });

  test("the guard allows URLs without a query string, and a ? outside a URL", () => {
    for (const line of [
      '{"detail":{"url":"https://data.uspto.gov/files/PTGRXML/2024/x.zip","host":"data.uspto.gov"}}',
      '{"detail":{"note":"why? no idea"}}',
    ]) {
      assert.doesNotThrow(() => assertNoSecrets({ line, keyEnv: "USPTO_API_KEY" }), line);
    }
  });
});

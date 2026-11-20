import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { create } from "../lib/store/s3.mjs";
import { fakeS3, tempDir } from "./helpers.mjs";

const PATH = "PTGRXML/2024/ipg240102.zip";
const REL = "uspto/ptgrxml/2024/ipg240102.zip";
const BODY = Buffer.from("zip bytes, pretend ".repeat(1000));
const SECRET = "test-secret-key";
/** sha256 of `BODY` */
const BODY_SHA = "6ca7063b1901c25076484aa40cbc5e895c2fceb3688c26783896fa02b733d881";
/** The fake's ETag for `BODY`: its md5, quoted */
const BODY_ETAG = '"10046ac0062c0c25afc8951ffab0d54e"';

const s3 = await fakeS3();
after(() => s3.close());

const ENV = {
  PATENT_FETCH_S3_ENDPOINT: s3.endpoint,
  PATENT_FETCH_S3_ACCESS_KEY_ID: s3.accessKeyId,
  PATENT_FETCH_S3_SECRET_ACCESS_KEY: SECRET,
};

let n = 0;
const bucketName = () => `store-bucket-${(n += 1)}`;

/**
 * @param {{ prefix?: string, env?: Record<string, string | undefined> }} [opts]
 * @returns {{ bucket: string, store: import("../lib/store/store.mjs").Store }}
 */
const open = ({ prefix = "", env = ENV } = {}) => {
  const bucket = bucketName();

  return { bucket, store: create({ location: `s3://${bucket}${prefix}`, env }) };
};

/** @returns {import("../lib/store/record.mjs").FileRecord} */
const record = () => ({
  v: 1,
  path: PATH,
  filesize: BODY.length,
  sha256: BODY_SHA,
  lastmodified: "2024-01-02 00:15:04",
  verifiedat: "2024-01-02T10:00:00.000Z",
  arrived: "api",
});

/** @returns {Promise<string>} */
const staged = async () => {
  const from = join(await tempDir(), "ipg240102.zip.part");
  await writeFile(from, BODY);

  return from;
};

describe("s3 create", () => {
  /**
   * @param {Record<string, string | undefined>} env
   * @param {string} message
   */
  const rejects = (env, message) =>
    assert.throws(() => create({ location: "s3://patents/raw", env }), {
      name: "UsageError",
      message,
    });

  test("kind and printable location", () => {
    const store = create({ location: "s3://patents/raw/", env: ENV });

    assert.equal(store.kind, "s3");
    assert.equal(store.location, "s3://patents/raw");
    assert.equal(create({ location: "s3://patents", env: ENV }).location, "s3://patents");
  });

  test("a missing endpoint or key names the variable", () => {
    rejects(
      { ...ENV, PATENT_FETCH_S3_ENDPOINT: undefined },
      "PATENT_FETCH_S3_ENDPOINT: not set; an s3 store needs it",
    );
    rejects(
      { ...ENV, PATENT_FETCH_S3_ACCESS_KEY_ID: "" },
      "PATENT_FETCH_S3_ACCESS_KEY_ID: not set; an s3 store needs it",
    );
    rejects(
      { ...ENV, PATENT_FETCH_S3_SECRET_ACCESS_KEY: undefined },
      "PATENT_FETCH_S3_SECRET_ACCESS_KEY: not set; an s3 store needs it",
    );
  });

  test("a bad endpoint is a usage error", () => {
    rejects(
      { ...ENV, PATENT_FETCH_S3_ENDPOINT: "nope" },
      "PATENT_FETCH_S3_ENDPOINT: not a valid URL",
    );
    rejects(
      { ...ENV, PATENT_FETCH_S3_ENDPOINT: "https://AKID:SECRET@x.example" },
      "PATENT_FETCH_S3_ENDPOINT: must have no userinfo, query, or fragment",
    );
  });

  test("a bad bucket name is rejected", () => {
    for (const location of ["s3://UPPER/raw", "s3://ab/raw", "s3://-bad-/raw", "s3:///raw"]) {
      assert.throws(() => create({ location, env: ENV }), {
        name: "UsageError",
        message: /^--store: invalid s3 location, .*isn't a valid bucket name/,
      });
    }
  });

  test("userinfo is rejected and never echoed", () => {
    assert.throws(() => create({ location: "s3://AKID:SECRET@patents/raw", env: ENV }), {
      name: "UsageError",
      message:
        "--store: invalid s3 location, it has userinfo; set the keys in the environment instead (expected s3://<bucket>[/<prefix>])",
    });
  });

  test("a query or fragment is rejected", () => {
    for (const location of ["s3://patents/raw?x=1", "s3://patents/raw#top", "s3://patents?"]) {
      assert.throws(() => create({ location, env: ENV }), {
        message: /^--store: invalid s3 location, it has a query or fragment/,
      });
    }
  });

  test("create does no I/O", () => {
    /** @type {string[]} */
    const calls = [];

    create({
      location: "s3://patents/raw",
      env: ENV,
      fetch: async (url) => {
        calls.push(String(url));
        return new Response();
      },
    });

    assert.deepEqual(calls, []);
  });
});

describe("s3 store put and probe", () => {
  test("the key has the prefix and the record is object metadata", async () => {
    const { bucket, store } = open({ prefix: "/raw" });

    await store.put({ rel: REL, from: await staged(), record: record() });

    const object = s3.objects.get(`${bucket}/raw/uspto/ptgrxml/2024/ipg240102.zip`);
    assert.deepEqual(object?.body, BODY);
    assert.deepEqual(object?.meta, {
      v: "1",
      path: "PTGRXML/2024/ipg240102.zip",
      filesize: "19000",
      sha256: BODY_SHA,
      lastmodified: "2024-01-02 00:15:04",
      verifiedat: "2024-01-02T10:00:00.000Z",
      arrived: "api",
    });
  });

  test("put sends If-None-Match, Content-Length, and an unsigned payload", async () => {
    const { bucket, store } = open();

    await store.put({ rel: REL, from: await staged(), record: record() });

    const sent = s3.requests.findLast((r) => r.method === "PUT" && r.key.startsWith(bucket));
    assert.equal(sent?.headers["if-none-match"], "*");
    assert.equal(sent?.headers["content-length"], "19000");
    assert.equal(sent?.headers["x-amz-content-sha256"], "UNSIGNED-PAYLOAD");
    assert.equal(JSON.stringify(sent?.headers).includes(SECRET), false);
  });

  test("put reports bytes and the probe after sees the record under a prefix", async () => {
    const { store } = open({ prefix: "/raw" });
    /** @type {number[]} */
    const seen = [];

    await store.put({
      rel: REL,
      from: await staged(),
      record: record(),
      onBytes: (bytes) => seen.push(bytes),
    });

    assert.equal(seen.at(-1), 19000);
    assert.deepEqual(await store.probe({ source: "uspto", path: PATH }), {
      present: true,
      size: 19000,
      record: record(),
      recordError: null,
      structure: null,
      etag: BODY_ETAG,
    });
  });

  test("probe lowercases the listing path into the key", async () => {
    const { bucket, store } = open({ prefix: "/raw" });

    await store.probe({ source: "uspto", path: PATH });

    assert.equal(
      s3.requests.findLast((r) => r.key.startsWith(bucket))?.key,
      `${bucket}/raw/uspto/ptgrxml/2024/ipg240102.zip`,
    );
  });

  test("an object with no metadata has no record", async () => {
    const { bucket, store } = open();
    s3.objects.set(`${bucket}/${REL}`, { body: BODY, meta: {} });

    assert.deepEqual(await store.probe({ source: "uspto", path: PATH }), {
      present: true,
      size: 19000,
      record: null,
      recordError: "no record in object metadata",
      structure: null,
      etag: BODY_ETAG,
    });
  });

  test("a record for another path is a record error", async () => {
    const { bucket, store } = open();
    s3.objects.set(`${bucket}/${REL}`, {
      body: BODY,
      meta: { ...metaOf({ ...record(), path: "PTGRXML/2024/other.zip" }) },
    });

    const probe = await store.probe({ source: "uspto", path: PATH });

    assert.equal(probe.record, null);
    assert.equal(probe.recordError, "record is for PTGRXML/2024/other.zip");
  });

  test("metadata that isn't a decimal fails recordProblem", async () => {
    const { bucket, store } = open();
    s3.objects.set(`${bucket}/${REL}`, {
      body: BODY,
      meta: { ...metaOf(record()), filesize: "0x10" },
    });

    assert.equal(
      (await store.probe({ source: "uspto", path: PATH })).recordError,
      '"filesize" must be a non-negative integer',
    );

    s3.objects.set(`${bucket}/${REL}`, { body: BODY, meta: { ...metaOf(record()), v: "01" } });

    assert.equal(
      (await store.probe({ source: "uspto", path: PATH })).recordError,
      'unknown version "01"',
    );
  });

  test("a 500 or 403 on HEAD stops the run, naming the key and status but no secret", async () => {
    const { bucket, store } = open({ prefix: "/raw" });

    for (const status of [500, 403]) {
      s3.fail("HEAD", `${bucket}/raw/${REL}`, status);

      await assert.rejects(store.probe({ source: "uspto", path: PATH }), (err) => {
        const { name, message } = /** @type {Error} */ (err);
        assert.equal(name, "StopError");
        assert.equal(
          message,
          `s3://${bucket}/raw/${REL}: HEAD failed with HTTP ${status}; stopped the run`,
        );
        return true;
      });
    }
  });

  test("a wrong secret is refused without leaking it", async () => {
    const { store } = open({ env: { ...ENV, PATENT_FETCH_S3_SECRET_ACCESS_KEY: "wrong-secret" } });

    await assert.rejects(store.probe({ source: "uspto", path: PATH }), (err) => {
      assert.match(
        /** @type {Error} */ (err).message,
        /listing the bucket was refused \(HTTP 403\); check the credentials/,
      );
      assert.equal(/** @type {Error} */ (err).message.includes("wrong-secret"), false);
      return true;
    });
  });

  test("put to an existing key is EEXIST and leaves the object", async () => {
    const { bucket, store } = open();
    s3.objects.set(`${bucket}/${REL}`, { body: Buffer.from("first"), meta: {} });

    await assert.rejects(store.put({ rel: REL, from: await staged(), record: record() }), {
      code: "EEXIST",
    });

    assert.equal(s3.objects.get(`${bucket}/${REL}`)?.body.toString(), "first");
  });

  test("a 500 on PUT stops the run", async () => {
    const { bucket, store } = open();
    s3.fail("PUT", `${bucket}/${REL}`, 500);

    await assert.rejects(store.put({ rel: REL, from: await staged(), record: record() }), {
      name: "StopError",
      message: `s3://${bucket}/${REL}: PUT failed with HTTP 500; stopped the run`,
    });
  });

  test("an upload whose HEAD disagrees is an error", async () => {
    const { bucket, store } = open();
    s3.fail("HEAD", `${bucket}/${REL}`, 404);

    await assert.rejects(store.put({ rel: REL, from: await staged(), record: record() }), {
      name: "StopError",
      message: `s3://${bucket}/${REL}: uploaded, but the object doesn't match what was sent; stopped the run`,
    });
  });

  test("an upload whose bytes don't match the record's sha256 stores nothing", async () => {
    const { bucket, store } = open();
    const from = await staged();

    await assert.rejects(
      store.put({ rel: REL, from, record: { ...record(), sha256: "b".repeat(64) } }),
      {
        name: "SourceMismatchError",
        message: `${from}: read sha256 ${BODY_SHA}, record says ${"b".repeat(64)}`,
      },
    );
    assert.equal(s3.objects.has(`${bucket}/${REL}`), false);
  });

  test("put rejects a record value S3 would trim, before any request", async () => {
    const { bucket, store } = open();

    await assert.rejects(
      store.put({
        rel: REL,
        from: await staged(),
        record: { ...record(), lastmodified: "2024-01-02 00:15:04 " },
      }),
      { message: "invalid file record: lastmodified can't be stored as S3 metadata" },
    );
    assert.equal(
      s3.requests.some((r) => r.key.startsWith(bucket)),
      false,
    );
  });

  test("a missing bucket stops the first probe, before it reads as a missing file", async () => {
    const { bucket, store } = open();
    s3.fail("GET", bucket, 404);

    await assert.rejects(store.probe({ source: "uspto", path: PATH }), {
      name: "StopError",
      message: `s3://${bucket}: no such bucket (HTTP 404); stopped the run`,
    });
  });

  test("a bucket the credentials can't list stops the first probe", async () => {
    const { bucket, store } = open();
    s3.fail("GET", bucket, 403);

    await assert.rejects(store.probe({ source: "uspto", path: PATH }), {
      name: "StopError",
      message: `s3://${bucket}: listing the bucket was refused (HTTP 403); check the credentials, and that they may list the bucket; stopped the run`,
    });
  });

  test("a failed bucket check is tried again by the next probe", async () => {
    const { bucket, store } = open();
    s3.fail("GET", bucket, 500);

    await assert.rejects(store.probe({ source: "uspto", path: PATH }), { name: "StopError" });
    s3.heal("GET", bucket);

    assert.equal((await store.probe({ source: "uspto", path: PATH })).present, false);
  });

  test("the bucket is checked once per store", async () => {
    const { bucket, store } = open();

    await store.probe({ source: "uspto", path: PATH });
    await store.probe({ source: "uspto", path: PATH });

    assert.deepEqual(
      s3.requests.filter((r) => r.key.startsWith(bucket)).map((r) => `${r.method} ${r.key}`),
      [`GET ${bucket}`, `HEAD ${bucket}/${REL}`, `HEAD ${bucket}/${REL}`],
    );
  });

  test("put rejects an invalid record before any request", async () => {
    const { bucket, store } = open();

    await assert.rejects(
      store.put({ rel: REL, from: await staged(), record: { ...record(), sha256: "x" } }),
      { message: 'invalid file record: "sha256" must be 64 lowercase hex characters' },
    );

    assert.equal(
      s3.requests.some((r) => r.key.startsWith(bucket)),
      false,
    );
  });
});

describe("s3 store get", () => {
  test("a missing object stops the run and leaves nothing at to", async () => {
    const { store } = open();
    const dir = await tempDir();

    await assert.rejects(store.get({ rel: REL, to: join(dir, "got.zip") }), {
      name: "StopError",
    });

    assert.deepEqual(await readdir(dir), []);
  });

  test("get refuses an existing file and leaves it alone", async () => {
    const { bucket, store } = open();
    s3.objects.set(`${bucket}/${REL}`, { body: BODY, meta: {} });
    const dir = await tempDir();
    await writeFile(join(dir, "got.zip"), "mine");

    await assert.rejects(store.get({ rel: REL, to: join(dir, "got.zip") }), { code: "EEXIST" });

    assert.equal(await readFile(join(dir, "got.zip"), "utf8"), "mine");
  });

  test("get reports total bytes", async () => {
    const { bucket, store } = open();
    s3.objects.set(`${bucket}/${REL}`, { body: BODY, meta: {} });
    /** @type {number[]} */
    const seen = [];

    await store.get({
      rel: REL,
      to: join(await tempDir(), "got.zip"),
      onBytes: (b) => seen.push(b),
    });

    assert.equal(seen.at(-1), 19000);
  });
});

describe("s3 store stalls", () => {
  test("a stalled GET body throws StallError and deletes the partial file", async () => {
    const { bucket, store } = open();
    s3.objects.set(`${bucket}/${REL}`, { body: BODY, meta: {} });
    s3.stall("GET", `${bucket}/${REL}`);
    const dir = await tempDir();

    await assert.rejects(store.get({ rel: REL, to: join(dir, "got.zip"), stallMs: 200 }), {
      name: "StallError",
      message: "s3 download stalled, with no data read for 0.2s",
    });

    assert.deepEqual(await readdir(dir), []);
  });

  test("a PUT that never answers throws StallError", async () => {
    const { bucket, store } = open();
    s3.stall("PUT", `${bucket}/${REL}`);

    await assert.rejects(
      store.put({ rel: REL, from: await staged(), record: record(), stallMs: 200 }),
      { name: "StallError", message: "s3 upload stalled, with no data read for 0.2s" },
    );
  });

  test("a HEAD that never answers throws StallError", async () => {
    const { bucket, store } = open();
    s3.stall("HEAD", `${bucket}/${REL}`);

    await assert.rejects(store.probe({ source: "uspto", path: PATH, stallMs: 200 }), {
      name: "StallError",
    });
  });

  test("an abort signal stops a get", async () => {
    const { store } = open();

    await assert.rejects(
      store.get({ rel: REL, to: join(await tempDir(), "got.zip"), signal: AbortSignal.abort() }),
      { name: "AbortError" },
    );
  });
});

/**
 * @param {import("../lib/store/record.mjs").FileRecord} rec
 * @returns {Record<string, string>}
 */
function metaOf(rec) {
  return Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, String(v)]));
}

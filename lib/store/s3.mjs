// The S3 store: files as objects in an S3-compatible bucket (R2, AWS S3, B2), with the record as
// user metadata. Path-style URLs, SigV4 headers, no multipart, no SDK.

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { SourceMismatchError, StopError, UsageError } from "../errors.mjs";
import { watched } from "../stall.mjs";
import { storePath } from "./layout.mjs";
import { recordProblem } from "./record.mjs";
import { encodeRfc3986, signRequest } from "./sigv4.mjs";
import { STORE_API } from "./store.mjs";

/** @typedef {import("./store.mjs").Probe} Probe */
/** @typedef {import("./store.mjs").Store} Store */
/** @typedef {import("./record.mjs").FileRecord} FileRecord */

export const apiVersion = STORE_API;

const ENDPOINT_ENV = "PATENT_FETCH_S3_ENDPOINT";
const KEY_ID_ENV = "PATENT_FETCH_S3_ACCESS_KEY_ID";
const SECRET_ENV = "PATENT_FETCH_S3_SECRET_ACCESS_KEY";
const REGION_ENV = "PATENT_FETCH_S3_REGION";

const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const DECIMAL_RE = /^(0|[1-9][0-9]*)$/;
const META_PREFIX = "x-amz-meta-";
/** Printable ASCII with no space at either end: HTTP would trim it, so the stored value differs. */
const META_VALUE_RE = /^(?:[!-~]|[!-~][ -~]*[!-~])$/;

/**
 * @param {{ env: Record<string, string | undefined>, name: string }} opts
 * @returns {string} a variable that must be set and non-empty
 * @throws {UsageError} naming the variable
 */
const required = ({ env, name }) => {
  const value = env[name];
  if (!value) {
    throw new UsageError(`${name}: not set; an s3 store needs it`);
  }

  return value;
};

/**
 * @param {string} location `s3://<bucket>[/<prefix>]`
 * @returns {{ bucket: string, prefix: string }}
 * @throws {UsageError} starting `--store:`, never echoing userinfo
 */
const parseLocation = (location) => {
  const bad = (/** @type {string} */ why) =>
    new UsageError(`--store: invalid s3 location, ${why} (expected s3://<bucket>[/<prefix>])`);

  if (/[?#]/.test(location)) {
    throw bad("it has a query or fragment");
  }

  /** @type {URL} */
  let url;
  try {
    url = new URL(location);
  } catch {
    throw bad("it isn't a valid URL");
  }

  if (url.username || url.password || location.includes("@")) {
    throw bad("it has userinfo; set the keys in the environment instead");
  }
  if (url.port) {
    throw bad("it has a port");
  }
  if (!BUCKET_RE.test(url.hostname)) {
    throw bad(`${JSON.stringify(url.hostname)} isn't a valid bucket name`);
  }

  /** @type {string} */
  let path;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    throw bad("the prefix isn't valid percent-encoding");
  }

  return { bucket: url.hostname, prefix: path.replace(/^\/+/, "").replace(/\/+$/, "") };
};

/**
 * @param {string} text
 * @returns {string} the endpoint's origin and path, with no trailing `/`
 * @throws {UsageError}
 */
const parseEndpoint = (text) => {
  /** @type {URL} */
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new UsageError(`${ENDPOINT_ENV}: not a valid URL`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new UsageError(`${ENDPOINT_ENV}: must be an http: or https: URL`);
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new UsageError(`${ENDPOINT_ENV}: must have no userinfo, query, or fragment`);
  }

  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
};

/**
 * @param {FileRecord} record
 * @returns {Record<string, string>} `x-amz-meta-*` headers, numbers as decimal strings
 */
const metaHeaders = (record) =>
  Object.fromEntries(Object.entries(record).map(([k, v]) => [`${META_PREFIX}${k}`, String(v)]));

/**
 * @param {Headers} headers
 * @returns {Record<string, string>} the user metadata, names without the prefix
 */
const metaOf = (headers) => {
  /** @type {Record<string, string>} */
  const meta = {};
  for (const [name, value] of headers) {
    if (name.startsWith(META_PREFIX)) {
      meta[name.slice(META_PREFIX.length)] = value;
    }
  }

  return meta;
};

/**
 * Open an S3 store. No I/O.
 *
 * @param {import("./store.mjs").StoreOptions} opts
 * @returns {Store}
 * @throws {UsageError} for a bad location, or an unset or invalid variable
 */
export const create = ({ location, env, fetch: fetchWith = fetch, now }) => {
  const { bucket, prefix } = parseLocation(location);
  const endpoint = parseEndpoint(required({ env, name: ENDPOINT_ENV }));
  const accessKeyId = required({ env, name: KEY_ID_ENV });
  const secretAccessKey = required({ env, name: SECRET_ENV });
  const region = env[REGION_ENV] || "auto";
  const printable = `s3://${bucket}${prefix ? `/${prefix}` : ""}`;

  /** @param {string} rel */
  const keyOf = (rel) => (prefix ? `${prefix}/${rel}` : rel);

  /**
   * One signed request, with the response handed to `handle`. Stalls and aborts settle at once.
   *
   * @template T
   * @param {{
   *   method: "HEAD" | "GET" | "PUT",
   *   key: string,
   *   query?: string,
   *   headers?: Record<string, string>,
   *   body?: (opts: { touch: () => void, track: import("../stall.mjs").Reads["track"] }) => AsyncIterable<Buffer>,
   *   signal?: AbortSignal,
   *   stallMs?: number,
   *   what: string,
   *   handle: (opts: { res: Response, reads: import("../stall.mjs").Reads }) => Promise<T>,
   * }} opts
   * @returns {Promise<T>}
   */
  const send = ({ method, key, query, headers, body, signal, stallMs, what, handle }) =>
    watched({
      signal,
      stallMs,
      what,
      work: async (reads) => {
        const path = key ? `/${key.split("/").map(encodeRfc3986).join("/")}` : "";
        const url = `${endpoint}/${bucket}${path}${query ? `?${query}` : ""}`;
        const { headers: signed } = signRequest({
          method,
          url,
          headers,
          region,
          accessKeyId,
          secretAccessKey,
          now,
        });
        /** @type {RequestInit & { duplex?: "half" }} */
        const init = { method, headers: signed, signal: reads.signal };
        if (body) {
          init.body = /** @type {NonNullable<RequestInit["body"]>} */ (
            /** @type {unknown} */ (Readable.from(body(reads), { objectMode: false }))
          );
          init.duplex = "half";
        }

        const res = await fetchWith(url, init);

        return handle({ res, reads });
      },
    });

  /**
   * @param {{ method: string, key: string, res: Response }} opts
   * @returns {Promise<never>}
   */
  const refused = async ({ method, key, res }) => {
    await res.body?.cancel().catch(() => {});

    throw new StopError(
      `s3://${bucket}${key ? `/${key}` : ""}: ${method} failed with HTTP ${res.status}; stopped the run`,
    );
  };

  /**
   * @param {{ key: string, signal?: AbortSignal, stallMs?: number }} opts
   * @returns {Promise<{
   *   size: number,
   *   meta: Record<string, string>,
   *   etag: string | null,
   * } | null>} `null` for a 404
   */
  const head = ({ key, signal, stallMs }) =>
    send({
      method: "HEAD",
      key,
      signal,
      stallMs,
      what: "s3 head",
      handle: async ({ res }) => {
        if (res.status === 404) {
          return null;
        }
        if (!res.ok) {
          return refused({ method: "HEAD", key, res });
        }

        const length = res.headers.get("content-length");
        if (length === null || !DECIMAL_RE.test(length)) {
          throw new StopError(`s3://${bucket}/${key}: HEAD gave no valid content-length`);
        }

        return {
          size: Number(length),
          meta: metaOf(res.headers),
          etag: res.headers.get("etag"),
        };
      },
    });

  /**
   * One listing of at most one key, so a mistyped or missing bucket stops the run before any probe
   * reads as missing and costs an ODP download. A HEAD's 404 can't tell a missing bucket from a
   * missing key.
   *
   * @param {{ signal?: AbortSignal, stallMs?: number }} opts
   * @returns {Promise<void>}
   */
  const checkBucket = ({ signal, stallMs }) =>
    send({
      method: "GET",
      key: "",
      query: "list-type=2&max-keys=1",
      signal,
      stallMs,
      what: "s3 bucket check",
      handle: async ({ res }) => {
        if (res.status === 404) {
          await res.body?.cancel().catch(() => {});
          throw new StopError(`s3://${bucket}: no such bucket (HTTP 404); stopped the run`);
        }
        if (res.status === 403) {
          await res.body?.cancel().catch(() => {});
          throw new StopError(
            `s3://${bucket}: listing the bucket was refused (HTTP 403); check the credentials, and that they may list the bucket; stopped the run`,
          );
        }
        if (!res.ok) {
          return refused({ method: "GET", key: "", res });
        }

        await res.body?.cancel().catch(() => {});
      },
    });
  /** @type {Promise<void> | null} */
  let bucketChecked = null;

  return {
    kind: "s3",
    location: printable,
    probe: async ({ source, path, signal, stallMs }) => {
      // A failed check is forgotten, so the next probe tries again.
      bucketChecked ??= checkBucket({ signal, stallMs }).catch((err) => {
        bucketChecked = null;
        throw err;
      });
      await bucketChecked;
      const found = await head({
        key: keyOf(storePath({ source, path })),
        signal,
        stallMs,
      });
      if (!found) {
        return { present: false, size: null, record: null, recordError: null, structure: null };
      }

      const { size, meta, etag } = found;
      /** @param {string} recordError */
      const broken = (recordError) => ({
        present: true,
        size,
        record: null,
        recordError,
        structure: null,
        etag,
      });

      if (Object.keys(meta).length === 0) {
        return broken("no record in object metadata");
      }

      const value = Object.fromEntries(
        Object.entries(meta).map(([k, v]) => [
          k,
          (k === "v" || k === "filesize") && DECIMAL_RE.test(v) ? Number(v) : v,
        ]),
      );
      const problem = recordProblem(value);
      if (problem !== null) {
        return broken(problem);
      }

      const record = /** @type {FileRecord} */ (value);
      if (record.path !== path) {
        return broken(`record is for ${record.path}`);
      }

      return { present: true, size, record, recordError: null, structure: null, etag };
    },
    get: async ({ rel, to, signal, stallMs, onBytes }) => {
      const key = keyOf(rel);
      let created = false;

      try {
        await send({
          method: "GET",
          key,
          signal,
          stallMs,
          what: "s3 download",
          handle: async ({ res, reads }) => {
            if (!res.ok || !res.body) {
              return refused({ method: "GET", key, res });
            }

            await mkdir(dirname(to), { recursive: true });
            const file = await open(to, "wx").catch(async (err) => {
              await res.body?.cancel().catch(() => {});
              throw err;
            });
            created = true;

            let bytes = 0;
            const source = Readable.fromWeb(
              /** @type {import("node:stream/web").ReadableStream} */ (res.body),
            );
            const sink = file.createWriteStream();
            reads.track(source);

            await pipeline(
              source,
              async function* (chunks) {
                for await (const chunk of chunks) {
                  bytes += chunk.length;
                  reads.touch();
                  onBytes?.(bytes);
                  yield chunk;
                }
              },
              sink,
            );
          },
        });
      } catch (err) {
        if (created) {
          await rm(to, { force: true });
        }

        throw err;
      }
    },
    put: async ({ rel, from, record, signal, stallMs, onBytes }) => {
      const problem = recordProblem(record);
      if (problem !== null) {
        throw new Error(`invalid file record: ${problem}`);
      }

      const meta = metaHeaders(record);
      const unsendable = Object.entries(meta).find(([, value]) => !META_VALUE_RE.test(value));
      if (unsendable) {
        throw new Error(
          `invalid file record: ${unsendable[0].slice(META_PREFIX.length)} can't be stored as S3 metadata`,
        );
      }

      const key = keyOf(rel);
      const { size } = await stat(from);
      /** @type {{ sha256: string | null }} the hash of what was read, once it's known */
      const read = { sha256: null };
      const mismatched = () =>
        read.sha256 !== null && read.sha256 !== record.sha256
          ? new SourceMismatchError({ from, sha256: read.sha256, expected: record.sha256 })
          : null;

      try {
        await send({
          method: "PUT",
          key,
          headers: {
            "content-length": String(size),
            "if-none-match": "*",
            "content-type": "application/octet-stream",
            // The server hashes the body and refuses it unless it matches the record.
            "x-amz-checksum-sha256": Buffer.from(record.sha256, "hex").toString("base64"),
            ...meta,
          },
          body: ({ touch, track }) => {
            const source = createReadStream(from);
            track(source);

            // Each chunk is sent one behind, so a mismatch ends the body short and nothing is stored.
            return (async function* () {
              const hash = createHash("sha256");
              let bytes = 0;
              /** @type {Buffer | null} */
              let held = null;
              for await (const chunk of source) {
                hash.update(chunk);
                if (held) {
                  yield held;
                }
                held = chunk;
                bytes += chunk.length;
                touch();
                onBytes?.(bytes);
              }

              read.sha256 = hash.digest("hex");
              const err = mismatched();
              if (err) {
                throw err;
              }
              if (held) {
                yield held;
              }
            })();
          },
          signal,
          stallMs,
          what: "s3 upload",
          handle: async ({ res }) => {
            if (res.status === 412) {
              await res.body?.cancel().catch(() => {});

              throw Object.assign(new Error(`s3://${bucket}/${key}: already exists`), {
                code: "EEXIST",
              });
            }
            if (!res.ok) {
              return refused({ method: "PUT", key, res });
            }

            await res.body?.cancel().catch(() => {});
          },
        });
      } catch (err) {
        // Past a key that already exists, a source that didn't match its record is the cause.
        const exists = /** @type {NodeJS.ErrnoException} */ (err).code === "EEXIST";
        throw (!exists && mismatched()) || err;
      }

      const stored = await head({ key, signal, stallMs });
      const differs = Object.entries(meta).find(
        ([name, value]) => stored?.meta[name.slice(META_PREFIX.length)] !== value,
      );
      if (!stored || stored.size !== size || differs) {
        throw new StopError(
          `s3://${bucket}/${key}: uploaded, but the object doesn't match what was sent; stopped the run`,
        );
      }
    },
  };
};

// AWS Signature Version 4 header signing, for the S3 store's HEAD, GET, and PUT requests. S3
// style: the path is encoded once, and the body is not hashed (`UNSIGNED-PAYLOAD`) unless the
// caller passes a hash.

import { createHash, createHmac } from "node:crypto";

import { nowUtc } from "../dates.mjs";

/** The `x-amz-content-sha256` value for a body that isn't hashed. */
export const UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD";

const ALGORITHM = "AWS4-HMAC-SHA256";
const METHODS = ["HEAD", "GET", "PUT"];
const TIMESTAMP_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/;

/**
 * @param {string} text
 * @returns {string} lowercase hex sha256
 */
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/**
 * @param {{ key: string | Buffer, text: string }} opts
 * @returns {Buffer}
 */
const hmac = ({ key, text }) => createHmac("sha256", key).update(text).digest();

/**
 * Percent-encode every byte except `A-Z a-z 0-9 - _ . ~`, as SigV4 requires.
 *
 * @param {string} text
 * @returns {string}
 */
export const encodeRfc3986 = (text) =>
  encodeURIComponent(text).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * @param {string} pathname an encoded URL path
 * @returns {string} each segment decoded, then encoded the SigV4 way
 */
const canonicalUri = (pathname) =>
  pathname
    .split("/")
    .map((segment) => encodeRfc3986(decodeURIComponent(segment)))
    .join("/") || "/";

/**
 * @param {URLSearchParams} params
 * @returns {string}
 */
const canonicalQuery = (params) =>
  [...params]
    .map(([name, value]) => [encodeRfc3986(name), encodeRfc3986(value)])
    .sort(([a = "", b = ""], [c = "", d = ""]) =>
      a === c ? (b < d ? -1 : b > d ? 1 : 0) : a < c ? -1 : 1,
    )
    .map(([name, value]) => `${name}=${value}`)
    .join("&");

/**
 * Sign a request.
 *
 * @param {{
 *   method: "HEAD" | "GET" | "PUT",
 *   url: string | URL,
 *   headers?: Record<string, string>,
 *   region: string,
 *   service?: string,
 *   accessKeyId: string,
 *   secretAccessKey: string,
 *   payloadHash?: string,
 *   payloadHeader?: boolean,
 *   now?: () => string,
 * }} opts `headers` are signed along with `host`, `x-amz-date`, and `x-amz-content-sha256`.
 *   `service` defaults to `s3`, `payloadHash` to `UNSIGNED-PAYLOAD`, and `now` to the current UTC
 *   timestamp. `payloadHeader: false` leaves `x-amz-content-sha256` out of the request, for
 *   services that don't take it
 * @returns {{
 *   headers: Record<string, string>,
 *   canonicalRequest: string,
 *   stringToSign: string,
 *   signature: string,
 * }} `headers` is everything to send, `authorization` included, and not `host`, which the HTTP
 *   client adds from the URL
 * @throws {Error} for an unsupported method, a missing key, or a bad clock value. Messages never
 *   include the keys
 */
export const signRequest = ({
  method,
  url,
  headers = {},
  region,
  service = "s3",
  accessKeyId,
  secretAccessKey,
  payloadHash = UNSIGNED_PAYLOAD,
  payloadHeader = true,
  now = nowUtc,
}) => {
  if (!METHODS.includes(method)) {
    throw new Error(`sigv4: unsupported method ${method}`);
  }
  if (!accessKeyId || !secretAccessKey) {
    throw new Error("sigv4: access key id and secret access key are required");
  }

  const time = now();
  const parts = TIMESTAMP_RE.exec(time);
  if (!parts) {
    throw new Error("sigv4: the clock must return a UTC YYYY-MM-DDTHH:mm:ss.sssZ time");
  }

  const [, year, month, day, hour, minute, second] = parts;
  const date = `${year}${month}${day}`;
  const stamp = `${date}T${hour}${minute}${second}Z`;
  const target = new URL(url);

  // Sent as given; only the canonical form trims and collapses spaces, as the spec says.
  /** @type {Record<string, string>} */
  const sent = {};
  for (const [name, value] of Object.entries(headers)) {
    sent[name.toLowerCase()] = value;
  }
  sent["x-amz-date"] = stamp;
  if (payloadHeader) {
    sent["x-amz-content-sha256"] = payloadHash;
  }
  /** @type {Record<string, string>} */
  const signed = { host: target.host };
  for (const [name, value] of Object.entries(sent)) {
    signed[name] = value.trim().replace(/ +/g, " ");
  }

  const names = Object.keys(signed).sort();
  const signedHeaders = names.join(";");
  const canonicalRequest = [
    method,
    canonicalUri(target.pathname),
    canonicalQuery(target.searchParams),
    `${names.map((name) => `${name}:${signed[name]}\n`).join("")}`,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const scope = `${date}/${region}/${service}/aws4_request`;
  const stringToSign = [ALGORITHM, stamp, scope, sha256(canonicalRequest)].join("\n");

  let key = hmac({ key: `AWS4${secretAccessKey}`, text: date });
  for (const text of [region, service, "aws4_request"]) {
    key = hmac({ key, text });
  }
  const signature = createHmac("sha256", key).update(stringToSign).digest("hex");

  sent.authorization = `${ALGORITHM} Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return { headers: sent, canonicalRequest, stringToSign, signature };
};

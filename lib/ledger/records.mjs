import { isTimestamp } from "../dates.mjs";

/**
 * Starts an attempt for a file. Written before any request is sent.
 *
 * @typedef {object} ReserveRecord
 * @property {1} v
 * @property {"reserve"} type
 * @property {string} id `<runId>.<seq>`, shared with its outcome
 * @property {string} at
 * @property {string} file `<product>/<fileName>`, what counts are kept by
 * @property {string} path the listing path under the product, with any year folder
 * @property {string} runId
 * @property {string} host
 * @property {number} pid
 */

/**
 * How an attempt ended. `sent: false` means it was refused and sent nothing.
 *
 * @typedef {object} OutcomeRecord
 * @property {1} v
 * @property {"outcome"} type
 * @property {string} id
 * @property {string} at
 * @property {boolean} sent
 * @property {SentResult | Refusal} result
 * @property {Record<string, unknown>} [detail] non-secret facts, such as status codes and bytes
 */

/**
 * A quota hit on a call that isn't a download, such as a listing. Blocks the whole key.
 *
 * @typedef {object} BlockRecord
 * @property {1} v
 * @property {"block"} type
 * @property {string} id
 * @property {string} at
 * @property {string} call the kind of call that was refused, such as `listing`
 * @property {Record<string, unknown>} [detail]
 */

/**
 * Lifts a block by hand.
 *
 * @typedef {object} UnblockRecord
 * @property {1} v
 * @property {"unblock"} type
 * @property {string} id
 * @property {string} at
 */

/**
 * A remote store's copy of a file that failed its checks when pulled. Later runs flag that copy
 * without pulling it while its ETag is unchanged.
 *
 * @typedef {object} BadRecord
 * @property {1} v
 * @property {"bad"} type
 * @property {string} id
 * @property {string} at
 * @property {string} location the store's printable location, such as `s3://patents/raw`
 * @property {string} path the file's store path, such as `uspto/ptgrxml/2024/ipg240102.zip`
 * @property {string} etag the object's ETag when it was found bad
 * @property {string} reason the bad reason, such as `sha256`
 * @property {string} detail what was wrong, as warned
 */

/** @typedef {ReserveRecord | OutcomeRecord | BlockRecord | UnblockRecord | BadRecord} LedgerRecord */
/** @typedef {"ok" | "rejected" | "quota-429" | "http-error" | "html" | "aborted" | "stalled"} SentResult */
/** @typedef {"key-blocked" | "quota-cap" | "likely-capped" | "needs-allow-repeat"} Refusal */

/** Results for `sent: true`. `ok` is a verified success. */
export const SENT_RESULTS = /** @type {const} */ ([
  "ok",
  "rejected",
  "quota-429",
  "http-error",
  "html",
  "aborted",
  "stalled",
]);

/** Results for `sent: false`, in the order they're checked. */
export const REFUSALS = /** @type {const} */ ([
  "key-blocked",
  "quota-cap",
  "likely-capped",
  "needs-allow-repeat",
]);

const FILE_RE = /^[^/?#\s]+\/[^/?#\s]+$/;
const PATH_RE = /^[^/?#\s]+(?:\/[^/?#\s]+)+$/;

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** @param {unknown} value */
const isText = (value) => typeof value === "string" && value.length > 0;

/**
 * @param {Record<string, unknown>} r
 * @returns {string | null}
 */
const reserveProblem = (r) => {
  if (typeof r.file !== "string" || !FILE_RE.test(r.file)) {
    return '"file" must be <product>/<fileName>';
  }
  if (typeof r.path !== "string" || !PATH_RE.test(r.path)) {
    return '"path" must be a listing path, with no host or query string';
  }
  if (
    r.path.split("/")[0] !== r.file.split("/")[0] ||
    !r.path.endsWith(`/${r.file.split("/")[1]}`)
  ) {
    return '"path" must be the same product and file name as "file"';
  }
  if (!isText(r.runId) || !isText(r.host) || !Number.isInteger(r.pid)) {
    return '"runId", "host", and "pid" are required';
  }

  return null;
};

/**
 * @param {Record<string, unknown>} r
 * @returns {string | null}
 */
const outcomeProblem = (r) => {
  const results = /** @type {readonly unknown[]} */ (r.sent === true ? SENT_RESULTS : REFUSALS);

  if (typeof r.sent !== "boolean") {
    return '"sent" must be true or false';
  }
  if (!results.includes(r.result)) {
    return `"result" ${JSON.stringify(r.result)} isn't valid for sent: ${r.sent}`;
  }
  if (r.detail !== undefined && !isObject(r.detail)) {
    return '"detail" must be an object';
  }

  return null;
};

/**
 * Check a parsed ledger line.
 *
 * @param {unknown} value
 * @returns {string | null} what's wrong, or `null` for a valid record
 */
export const recordProblem = (value) => {
  if (!isObject(value)) {
    return "not a JSON object";
  }
  if (value.v !== 1) {
    return `unknown version ${JSON.stringify(value.v)}`;
  }
  if (!isText(value.id)) {
    return '"id" is required';
  }
  if (!isTimestamp(value.at)) {
    return `"at" ${JSON.stringify(value.at)} isn't a UTC YYYY-MM-DDTHH:mm:ss.sssZ time`;
  }

  switch (value.type) {
    case "reserve":
      return reserveProblem(value);
    case "outcome":
      return outcomeProblem(value);
    case "block":
      return isText(value.call) ? null : '"call" is required';
    case "unblock":
      return null;
    case "bad":
      return ["location", "path", "etag", "reason", "detail"].every((k) => isText(value[k]))
        ? null
        : '"location", "path", "etag", "reason", and "detail" are required';
    default:
      return `unknown type ${JSON.stringify(value.type)}`;
  }
};

/** A URL with a query string, which for a signed URL holds its credentials. */
const URL_QUERY_RE = /[a-z][a-z\d+.-]*:\/\/[^\s"?#]*\?/i;

/**
 * Refuse to write a line holding a secret: the API key, such as a request header copied into
 * `detail` by mistake, or a URL with a query string, such as a signed download link.
 *
 * @param {{ line: string, key?: string, keyEnv: string }} opts `key` is the key's value, when set
 * @throws {Error} naming the guard, never the secret
 */
export const assertNoSecrets = ({ line, key, keyEnv }) => {
  if (key && line.includes(key)) {
    throw new Error(`ledger: refused to write a record that contains the value of ${keyEnv}`);
  }
  if (URL_QUERY_RE.test(line)) {
    throw new Error("ledger: refused to write a record that contains a URL query string");
  }
};

import { catalogPath } from "../catalog.mjs";
import { productUrl, webUrl } from "../urls.mjs";

/**
 * A manual download link, for a person in a browser.
 *
 * @typedef {object} ManualLink
 * @property {string} url
 * @property {boolean} exact true for the file's own URL; false for its product page, where the
 *   person has to find the file
 */

/**
 * The ODP website link for a file: from the recorded listing path, else from the `list` catalog,
 * else the product page.
 *
 * @param {{ file: string, path?: string }} opts `file` is `<product>/<fileName>`; `path` is the
 *   listing path from a reservation, when known
 * @returns {ManualLink}
 */
export const manualLink = ({ file, path }) => {
  const [product = "", name = ""] = file.split("/");
  const known = path ?? catalogPath({ product, file: name });

  return known ? { url: webUrl(known), exact: true } : { url: productUrl(product), exact: false };
};

/**
 * @param {ManualLink} link
 * @returns {string} the link with advice, for a refusal message
 */
export const describeLink = ({ url, exact }) =>
  exact
    ? `download it by hand at ${url} (the website allows a few tries per file)`
    : `find the file on ${url} and download it by hand (the website allows a few tries per file)`;

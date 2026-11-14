/** Prefix of a website (human) download URL. */
export const HUMAN_URL_BASE = "https://data.uspto.gov/ui/datasets/products/files/";

/** Prefix of a bare ODP API download URL. */
export const API_URL_BASE = "https://api.uspto.gov/api/v1/datasets/products/files/";

/**
 * @param {string} path `{product}/{year}/{file}`
 * @returns {string}
 */
export const humanUrl = (path) => HUMAN_URL_BASE + path;

/**
 * @param {string} path `{product}/{year}/{file}`
 * @returns {string}
 */
export const apiUrl = (path) => API_URL_BASE + path;

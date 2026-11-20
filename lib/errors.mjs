/**
 * @param {unknown} err
 * @returns {string} a short, non-secret description of a failed request: its cause's code, such as
 *   `ECONNRESET`, else its message
 */
export const describeError = (err) => {
  const cause = err instanceof Error ? /** @type {{ code?: unknown }} */ (err.cause) : undefined;

  return String(cause?.code ?? (err instanceof Error ? err.message : err));
};

/** A bad flag or value. The CLI prints the message and exits 1. */
export class UsageError extends Error {
  name = "UsageError";
}

/** A stop for the user to act on, such as a quota refusal or a busy lock. The CLI exits 2. */
export class StopError extends Error {
  name = "StopError";
}

/**
 * A store's `put` read bytes from its source that don't match the record's sha256, and stored
 * nothing. The source copy is bad.
 */
export class SourceMismatchError extends Error {
  name = "SourceMismatchError";

  /** @param {{ from: string, sha256: string, expected: string }} opts */
  constructor({ from, sha256, expected }) {
    super(`${from}: read sha256 ${sha256}, record says ${expected}`);
    this.from = from;
    this.sha256 = sha256;
    this.expected = expected;
  }
}

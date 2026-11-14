/** A bad flag or value. The CLI prints the message and exits 1. */
export class UsageError extends Error {
  name = "UsageError";
}

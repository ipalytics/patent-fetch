/** A bad flag or value. The CLI prints the message and exits 1. */
export class UsageError extends Error {
  name = "UsageError";
}

/** A stop for the user to act on, such as a quota refusal or a busy lock. The CLI exits 2. */
export class StopError extends Error {
  name = "StopError";
}

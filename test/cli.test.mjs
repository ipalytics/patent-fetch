import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);
const BIN = new URL("../bin/patent-fetch.mjs", import.meta.url).pathname;

/**
 * Run the CLI and capture its result, without throwing on a nonzero exit.
 *
 * @param {...string} args
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
const cli = async (...args) => {
  try {
    const { stdout, stderr } = await run(process.execPath, [BIN, ...args]);
    return { code: 0, stdout, stderr };
  } catch (err) {
    const { code, stdout, stderr } =
      /** @type {{ code: number, stdout: string, stderr: string }} */ (err);
    return { code, stdout, stderr };
  }
};

test("no subcommand prints usage to stderr and exits 1", async () => {
  const { code, stdout, stderr } = await cli();
  assert.equal(code, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /^Usage: patent-fetch <command>/);
  assert.match(stderr, /^ {2}list /m);
});

test("unknown subcommand prints usage to stderr and exits 1", async () => {
  const { code, stdout, stderr } = await cli("frobnicate");
  assert.equal(code, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /unknown command "frobnicate"/);
  assert.match(stderr, /^ {2}list /m);
});

test("--help prints usage to stdout and exits 0", async () => {
  const { code, stdout, stderr } = await cli("--help");
  assert.equal(code, 0);
  assert.equal(stderr, "");
  assert.match(stdout, /^Usage: patent-fetch <command>/);
  assert.match(stdout, /^ {2}list /m);
});

test("list --help prints flags and defaults to stdout and exits 0", async () => {
  const { code, stdout, stderr } = await cli("list", "--help");
  assert.equal(code, 0);
  assert.equal(stderr, "");
  assert.match(stdout, /^Usage: patent-fetch list/);
  for (const flag of ["--type", "--country", "--year", "--from", "--to"]) {
    assert.match(stdout, new RegExp(`^ {2}${flag} `, "m"));
  }
  assert.match(stdout, /default: grant/);
  assert.match(stdout, /default: US/);
});

test("unknown flag names it on stderr, leaves stdout empty, and exits 1", async () => {
  const { code, stdout, stderr } = await cli("list", "--color", "red");
  assert.equal(code, 1);
  assert.equal(stdout, "");
  assert.equal(stderr, "patent-fetch: Unknown option '--color'\n");
});

test("missing flag value names it and exits 1", async () => {
  const { code, stdout, stderr } = await cli("list", "--from");
  assert.equal(code, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /--from/);
});

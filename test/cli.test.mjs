import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);
const BIN = join(import.meta.dirname, "../bin/patent-fetch.mjs");

/**
 * Run the CLI and capture its result, without throwing on a nonzero exit. The environment holds
 * only `PATH`, so no API key is ever set.
 *
 * @param {...string} args
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
const cli = async (...args) => {
  try {
    const { stdout, stderr } = await run(process.execPath, [BIN, ...args], {
      env: { PATH: process.env.PATH },
      maxBuffer: 16 * 1024 * 1024,
    });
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

test("list prints a JSON array of rows with exactly the spec fields, and needs no key", async () => {
  const { code, stdout, stderr } = await cli("list", "--year", "2024");
  assert.equal(code, 0);
  assert.equal(stderr, "");
  const rows = JSON.parse(stdout);
  assert.ok(Array.isArray(rows));
  assert.equal(rows.length, 55);
  for (const row of rows) {
    assert.deepEqual(Object.keys(row), [
      "date",
      "type",
      "country",
      "product",
      "file",
      "revision",
      "webUrl",
      "apiUrl",
    ]);
  }
});

test("list with an empty range prints [], a notice, and exits 0", async () => {
  const { code, stdout, stderr } = await cli("list", "--type", "application", "--year", "2000");
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(stdout), []);
  assert.equal(
    stderr,
    "patent-fetch: no application files in range; applications start on 2001-03-15\n",
  );
});

test("list past the snapshot keeps the notice off stdout", async () => {
  const { code, stdout, stderr } = await cli("list", "--year", "2026");
  assert.equal(code, 0);
  assert.ok(Array.isArray(JSON.parse(stdout)));
  assert.equal(
    stderr,
    "patent-fetch: revisions posted after the catalog snapshot (2026-11-08) aren't known\n",
  );
});

test("list usage errors name the flag and leave stdout empty", async () => {
  for (const [args, message] of /** @type {const} */ ([
    [["--from", "2024-13"], "patent-fetch: --from: invalid date"],
    [["--country", "EP", "--year", "2024"], "patent-fetch: --country: only US is supported"],
  ])) {
    const { code, stdout, stderr } = await cli("list", ...args);
    assert.equal(code, 1);
    assert.equal(stdout, "");
    assert.ok(stderr.startsWith(message), stderr);
  }
});

test("an unexpected error prints one stderr line and exits 1", async () => {
  // Preload a module that makes Date.now throw a two-line error, so `list` fails unexpectedly.
  const boom = `data:text/javascript,${encodeURIComponent(
    "Date.now = () => { throw new Error('boom\\nsecond line'); };",
  )}`;
  await assert.rejects(
    run(process.execPath, ["--import", boom, BIN, "list"], { env: { PATH: process.env.PATH } }),
    { code: 1, stdout: "", stderr: "patent-fetch: unexpected error: boom\n" },
  );
});

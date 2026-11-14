#!/usr/bin/env node

/* oxlint-disable no-console -- the CLI writes results to stdout and messages to stderr */

import { parseArgs } from "node:util";

import { list } from "../lib/actions/list.mjs";
import { todayUtc } from "../lib/dates.mjs";
import { UsageError } from "../lib/errors.mjs";

/**
 * @typedef {object} Command
 * @property {string} name
 * @property {string} summary one line for the top-level usage
 * @property {Record<string, { type: "string", default?: string }>} options string flags only, for
 *   now; widen when a command needs a boolean flag
 * @property {string} help
 * @property {(values: Record<string, string | undefined>) => Promise<number | void>} run resolves to
 *   an exit code, or nothing for 0
 */

/** @type {Command[]} */
const COMMANDS = [
  {
    name: "list",
    summary: "List weekly US bulk files for a type and date range",
    options: {
      type: { type: "string", default: "grant" },
      country: { type: "string", default: "US" },
      year: { type: "string" },
      from: { type: "string" },
      to: { type: "string" },
    },
    help: `Usage: patent-fetch list [options]

List the weekly US full-text bulk files for a type and date range, as a JSON array.

Options:
  --type <grant|application>  File type (default: grant)
  --country <US>              Country; only US is supported (default: US)
  --year <YYYY>               One calendar year; use instead of --from/--to
  --from <date>               Range start: YYYY, YYYY-MM, or YYYY-MM-DD
                              (default: the first week of the type)
  --to <date>                 Range end, same formats (default: today, UTC)
  -h, --help                  Show this help`,
    run: async ({ type, country, year, from, to }) => {
      const { rows, notices } = list({ type, country, year, from, to, today: todayUtc() });
      for (const notice of notices) {
        console.error(`patent-fetch: ${notice}`);
      }

      console.log(JSON.stringify(rows, null, 2));
    },
  },
];

const USAGE = `Usage: patent-fetch <command> [options]

Commands:
${COMMANDS.map(({ name, summary }) => `  ${name.padEnd(8)}${summary}`).join("\n")}

Run "patent-fetch <command> --help" for a command's options.`;

/**
 * @param {unknown} err
 * @returns {boolean}
 */
const isParseArgsError = (err) =>
  err instanceof TypeError && "code" in err && String(err.code).startsWith("ERR_PARSE_ARGS_");

/**
 * @param {string[]} argv
 * @returns {Promise<number>} exit code
 */
const main = async (argv) => {
  const [name, ...args] = argv;
  if (name === "--help" || name === "-h") {
    console.log(USAGE);
    return 0;
  }

  const command = COMMANDS.find((c) => c.name === name);
  if (!command) {
    console.error(name ? `patent-fetch: unknown command "${name}"\n\n${USAGE}` : USAGE);
    return 1;
  }

  const { values } = parseArgs({
    args,
    options: { ...command.options, help: { type: "boolean", short: "h" } },
    strict: true,
  });
  const { help, ...flags } = values;
  if (help) {
    console.log(command.help);
    return 0;
  }

  return (await command.run(flags)) ?? 0;
};

if (import.meta.main) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      const usage = err instanceof UsageError || isParseArgsError(err);
      const message = err instanceof Error ? err.message : String(err);
      console.error(`patent-fetch: ${usage ? "" : "unexpected error: "}${message.split("\n")[0]}`);
      process.exitCode = 1;
    });
}

import { getStack } from "@bootstack/core";
import { existsSync } from "node:fs";
import process from "node:process";
import { parseCommand, type Command } from "./args";
import { COMMANDS } from "./commands";
import { hasTerminal, openApp } from "./commands/ui";
import { printCommandHelp, printHelp } from "./help";
import { screenOf } from "./layout";
import { CliError, EXIT, note, paint, print } from "./output";
import { argument, PROGRAM } from "./program";
import { isLink } from "./setup";
import { didYouMean } from "./suggest";

declare const BOOTSTACK_VERSION: string;

function findCommand(name: string): Command {
  const command = COMMANDS.find((entry) => entry.name === name || entry.aliases?.includes(name));
  if (command) return command;
  const isSetup = isLink(name) || existsSync(name) || name.split("+").every((part) => getStack(part) || existsSync(part));
  throw new CliError(`Unknown command "${name}"`, EXIT.usage, [
    ...(isSetup
      ? [`This is a setup. To see what it does: ${PROGRAM} plan ${argument(name)}`]
      : didYouMean(name, COMMANDS.flatMap((entry) => [entry.name, ...(entry.aliases ?? [])]))),
    `See all commands with: ${PROGRAM} --help`,
  ]);
}

async function main(argv: string[]): Promise<number> {
  const [first, ...rest] = argv;
  if (first === undefined) {
    if (hasTerminal()) return openApp();
    printHelp(screenOf());
    return EXIT.usage;
  }
  if (first === "help" || first === "--help" || first === "-h") {
    const topic = first === "help" ? rest.find((word) => !word.startsWith("-")) : undefined;
    if (topic === undefined) printHelp(screenOf());
    else printCommandHelp(screenOf(), findCommand(topic));
    return EXIT.ok;
  }
  if (first === "--version" || first === "-v" || first === "-V" || first === "version") {
    print(BOOTSTACK_VERSION);
    return EXIT.ok;
  }
  const command = findCommand(first);
  const end = rest.indexOf("--");
  const flags = end === -1 ? rest : rest.slice(0, end);
  if (flags.includes("--help") || flags.includes("-h")) {
    printCommandHelp(screenOf(), command);
    return EXIT.ok;
  }
  return command.run(parseCommand(command, rest));
}

// Closing a pipe early, as in `bootstack search | head`, is not an error.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") process.exit(EXIT.ok);
  throw error;
});

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof CliError)) throw error;
  note(`${paint("red", "error:", process.stderr)} ${error.message}`);
  for (const detail of error.details) note(`  ${detail}`);
  process.exitCode = error.exitCode;
}

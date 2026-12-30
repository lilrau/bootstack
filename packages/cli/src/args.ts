import { parseArgs } from "node:util";
import { CliError, EXIT } from "./output";
import { PROGRAM } from "./program";
import { didYouMean } from "./suggest";

/** What an argument stands for. Names it in the help and decides what the shell completes. */
export type ValueKind = "setup" | "file" | "folder" | "distro" | "category" | "stack" | "app" | "shell" | "command" | "name" | "url" | "words";

export interface Option {
  help: string;
  short?: string;
  /** What follows the option. Without it, the option is a switch. */
  value?: ValueKind;
}

export const GROUPS = ["Build", "This machine", "Share", "Catalog", "Other"] as const;
export type Group = (typeof GROUPS)[number];

export interface Command {
  name: string;
  aliases?: readonly string[];
  group: Group;
  /** Arguments shown in the usage line. */
  usage: string;
  summary: string;
  /** The order here is the order in the help. */
  options: Readonly<Record<string, Option>>;
  examples: readonly string[];
  /** Allowed number of positional arguments, and what they are. */
  positionals: { min: number; max: number; kind?: ValueKind };
  run: (context: Context) => Promise<number>;
}

export interface Context {
  positionals: string[];
  flag: (name: string) => boolean;
  value: (name: string) => string | undefined;
}

/** Node explains its own options well, but not which one was meant. */
function explain(error: unknown, command: Command): CliError {
  const message = error instanceof Error ? (error.message.split(". ")[0] ?? error.message) : String(error);
  const unknown = /^Unknown option '--?([^']+)'/.exec(message)?.[1];
  const similar = unknown === undefined ? [] : didYouMean(unknown, Object.keys(command.options)).map((text) => text.replace(/(: |, )/g, "$1--"));
  return new CliError(message, EXIT.usage, [...similar, `See: ${PROGRAM} ${command.name} --help`]);
}

/** Stands in for a dash that would be taken for an option. */
const STDIN = "\0";

export function parseCommand(command: Command, argv: string[]): Context {
  const options = Object.fromEntries(
    Object.entries(command.options).map(([name, { short, value }]) => [
      name,
      { type: value === undefined ? ("boolean" as const) : ("string" as const), ...(short === undefined ? {} : { short }) },
    ]),
  );
  let parsed: ReturnType<typeof parseArgs>;
  try {
    // "-+gaming" is stdin joined with a stack, and no option starts like that.
    parsed = parseArgs({ args: argv.map((text) => text.replace(/^-(?=\+)/, STDIN)), options, allowPositionals: true, strict: true });
  } catch (error) {
    throw explain(error, command);
  }
  const { values } = parsed;
  const positionals = parsed.positionals.map((text) => text.replace(STDIN, "-"));
  const usage = `Usage: bootstack ${command.name} ${command.usage}`;
  if (positionals.length < command.positionals.min) throw new CliError("Missing argument", EXIT.usage, [usage]);
  if (positionals.length > command.positionals.max) {
    throw new CliError(`Unexpected argument: ${positionals.slice(command.positionals.max).join(" ")}`, EXIT.usage, [usage]);
  }
  if (positionals.flatMap((text) => text.split("+")).filter((text) => text === "-").length > 1) throw new CliError("Only one setup can come from stdin", EXIT.usage);
  return {
    positionals,
    flag: (name) => values[name] === true,
    value: (name) => {
      const value = values[name];
      return typeof value === "string" ? value : undefined;
    },
  };
}

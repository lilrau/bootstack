import { shellQuote } from "@bootstack/core";
import { basename, relative } from "node:path";
import process from "node:process";

/** Writes an argument the way a shell needs it. */
export const argument = (text: string): string => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : shellQuote(text));

/** The command that runs this program: its name once it is installed, `node` and the file otherwise. */
export function programCommand(script: string | undefined, folder: string): string {
  if (script === undefined || basename(script) === "bootstack") return "bootstack";
  const near = relative(folder, script);
  return `node ${argument(near !== "" && near.length < script.length ? near : script)}`;
}

/** For every command somebody may paste. Usage lines and examples say `bootstack`. */
export const PROGRAM = programCommand(process.argv[1], process.cwd());

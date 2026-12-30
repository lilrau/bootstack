import { STACKS } from "@bootstack/core";
import { GROUPS, type Command } from "./args";
import { COMMANDS } from "./commands";
import { grid, heading, paragraph, type Row, type Screen } from "./layout";

const EXAMPLES: readonly [string, string][] = [
  ["bootstack", "build a setup in the full-screen app"],
  ["bootstack scan -o my-setup.json", "save this machine before you reinstall"],
  ["bootstack diff my-setup.json", "see what the new one is missing"],
  ["bootstack apply my-setup.json", "install it"],
];

const INPUTS: readonly [string, string][] = [
  ["my-setup.json", "a file, or - for stdin"],
  ["base+gaming", `stacks, one or several: ${STACKS.map((stack) => stack.id).join(", ")}`],
  ["https://...", "a share link, or the address of a JSON file"],
  ["my-setup.json+gaming", "several of these together. The first one wins"],
];

const EXIT_CODES = "Exit codes: 0 ok, 1 failed, 2 wrong usage, 3 machine not ready, 4 invalid setup, 130 cancelled.";

const rows = (list: readonly (readonly string[])[]): Row[] => list.map((cells) => ({ cells }));

export function printHelp(screen: Screen): void {
  paragraph(screen, "BootStack rebuilds a Linux machine from a setup, and captures the one you have.", { indent: 0 });
  screen.line(`\nUsage: ${screen.paint("bold", "bootstack")} <command> [options]`);
  const width = Math.max(...COMMANDS.map((command) => command.name.length));
  for (const group of GROUPS) {
    heading(screen, group);
    grid(screen, rows(COMMANDS.filter((command) => command.group === group).map((command) => [command.name, command.summary])), { min: width, styles: ["cyan"] });
  }
  heading(screen, "A setup can be");
  grid(screen, rows(INPUTS), { styles: ["cyan"] });
  heading(screen, "Start here");
  grid(screen, rows(EXAMPLES), { max: 40, styles: [undefined, "dim"] });
  screen.line();
  paragraph(screen, "Options of a command: bootstack <command> --help", { indent: 0 });
  paragraph(screen, EXIT_CODES, { indent: 0, style: "dim" });
}

export function printCommandHelp(screen: Screen, command: Command): void {
  paragraph(screen, `${command.summary}.`, { indent: 0 });
  screen.line(`\nUsage: ${screen.paint("bold", `bootstack ${command.name}`)} ${command.usage}`);
  if (command.aliases) screen.line(`Also: ${command.aliases.map((name) => `bootstack ${name}`).join(", ")}`);
  if (command.positionals.kind === "setup") paragraph(screen, "A setup is a file, a link, stacks such as base+gaming, or - for stdin. A plus sign joins them: my-setup.json+gaming.", { indent: 0 });
  heading(screen, "Options");
  const options = Object.entries(command.options).map(([name, { short, value, help }]) => [`${short ? `-${short}, ` : "    "}--${name}${value ? ` <${value}>` : ""}`, help]);
  grid(screen, rows([...options, ["-h, --help", "Show this help"]]), { styles: ["cyan"] });
  heading(screen, "Examples");
  for (const example of command.examples) screen.line(`  ${example}`);
}

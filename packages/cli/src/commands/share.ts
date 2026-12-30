import { buildShareUrl, countItems, createBundle, createPlan, DISTROS, generateReadme, LONG_LINK_LENGTH, retarget, SETUP_FILENAME, withoutCommands, type Profile } from "@bootstack/core";
import { existsSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import type { Command } from "../args";
import { writeOutput } from "../files";
import { screenOf } from "../layout";
import { CliError, EXIT, hasUnicode, note, print, warn } from "../output";
import { argument, PROGRAM } from "../program";
import { basesOf, loadSetup, parseDistroFlag, warnIssues } from "../setup";
import { distroOption, FORCE_OPTION, noteComplete, outputOption, WEB_URL_OPTION, webUrl } from "./shared";

/** Makes the link, and says what is different about the setup behind it. */
export function shareLink(profile: Profile, url: string | undefined): string {
  const { removed } = withoutCommands(profile);
  if (removed) warn(`Left out ${removed}: links may not run code. Share the file instead to keep everything`);
  const link = buildShareUrl(profile, webUrl(url));
  if (link.length > LONG_LINK_LENGTH) warn(`This link has ${link.length} characters. Some chat apps cut long links; the file is safer`);
  return link;
}

/** The setup, moved to another distro when somebody asks for one. */
async function open(input: string, flag: string | undefined): Promise<Profile> {
  const distro = parseDistroFlag(flag);
  const setup = await loadSetup(input, distro);
  warnIssues(setup.warnings);
  noteComplete(setup);
  return distro ? retarget(setup.profile, distro) : setup.profile;
}

export const share: Command = {
  name: "share",
  group: "Share",
  usage: "<setup> [options]",
  summary: "Turn a setup into a link that opens in the web app",
  options: { distro: distroOption("Share it for this distro instead of the one in the setup"), "web-url": WEB_URL_OPTION },
  examples: ["bootstack share my-setup.json", "bootstack share base+terminal --distro arch"],
  positionals: { min: 1, max: 1, kind: "setup" },
  async run({ positionals: [input = ""], value }) {
    print(shareLink(await open(input, value("distro")), value("web-url")));
    return EXIT.ok;
  },
};

export const readme: Command = {
  name: "readme",
  group: "Share",
  usage: "<setup> [options]",
  summary: "Describe a setup in Markdown, for a repository",
  options: { distro: distroOption(), output: outputOption(), force: FORCE_OPTION, "web-url": WEB_URL_OPTION },
  examples: ["bootstack readme my-setup.json -o README.md"],
  positionals: { min: 1, max: 1, kind: "setup" },
  async run({ positionals: [input = ""], value, flag }) {
    const text = generateReadme(await open(input, value("distro")), webUrl(value("web-url")));
    const output = value("output");
    if (output === undefined) process.stdout.write(text);
    else {
      writeOutput(output, text, { force: flag("force") });
      note(`Wrote ${output}.`);
    }
    return EXIT.ok;
  },
};

/** What each file of the bundle is for, next to its name. */
function describeFile(path: string, profile: Profile): string {
  if (path === SETUP_FILENAME) return "the setup itself";
  return path.endsWith(".sh") ? `install script for ${DISTROS[profile.distro].name}` : "what is in it and how to restore it";
}

export const bundle: Command = {
  name: "bundle",
  group: "Share",
  usage: "<setup> -o <folder> [options]",
  summary: "Write a folder to publish: README, setup and script",
  options: {
    output: { short: "o", value: "folder", help: "Folder to write to. It is created if needed" },
    distro: distroOption(),
    force: { short: "f", help: "Replace files that exist" },
    "web-url": WEB_URL_OPTION,
  },
  examples: ["bootstack bundle my-setup.json -o my-setup", "bootstack bundle base+gaming -o ~/setup --distro fedora"],
  positionals: { min: 1, max: 1, kind: "setup" },
  async run({ positionals: [input = ""], value, flag }) {
    const folder = value("output");
    if (folder === undefined) throw new CliError("Choose a folder with -o", EXIT.usage, [`For example: ${PROGRAM} bundle my-setup.json -o my-setup`]);
    const profile = await open(input, value("distro"));
    const files = createBundle(profile, webUrl(value("web-url")));
    // Checked up front, so a refusal never leaves half a bundle behind.
    const existing = files.filter(({ path }) => existsSync(join(folder, path)));
    if (existing.length > 0 && !flag("force")) {
      throw new CliError(`${folder} already has ${existing.map(({ path }) => path).join(", ")}`, EXIT.failed, ["Pass --force to replace what is there"]);
    }
    const setupFile = join(folder, SETUP_FILENAME);
    const bases = basesOf(setupFile).join(", ");
    for (const { path, content, executable } of files) writeOutput(join(folder, path), content, { force: true, executable });
    if (bases !== "") warn(`${setupFile} does not build on ${bases} any more. It is complete now`);

    const { paint, line } = screenOf();
    const [branch, last] = hasUnicode() ? ["├──", "└──"] : ["|--", "`--"];
    const width = Math.max(...files.map(({ path }) => path.length));
    line(`${paint("bold", folder)}  ${countItems(createPlan(profile).items.filter((item) => item.resolution))} for ${DISTROS[profile.distro].name}`);
    files.forEach(({ path }, index) => line(`${paint("dim", index === files.length - 1 ? last : branch)} ${path.padEnd(width)}  ${paint("dim", describeFile(path, profile))}`));
    line();
    line(paint("bold", "Publish it"));
    line(`  cd ${argument(folder)}`);
    if (!existsSync(join(folder, ".git"))) line("  git init");
    line(`  git add ${files.map(({ path }) => path).join(" ")}`);
    line('  git commit -m "Add my Linux setup"');
    if (!existsSync(join(folder, ".git"))) line("  git remote add origin git@github.com:YOU/REPOSITORY.git");
    line("  git push -u origin HEAD");
    return EXIT.ok;
  },
};

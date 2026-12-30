import {
  CATALOG,
  CATEGORIES,
  createPlan,
  createProfile,
  DISTROS,
  getApp,
  getStack,
  noteFor,
  resolveApp,
  searchCatalog,
  packageText,
  sourceName,
  sourcesFor,
  STACKS,
} from "@bootstack/core";
import type { Command } from "../args";
import { cellBar, cellLines, grid, legend, paragraph, screenOf, sourceMark, tallyPlan, title, type Row } from "../layout";
import { CliError, EXIT, marks, note, padEnd, plural, printJson } from "../output";
import { PROGRAM } from "../program";
import { closest, didYouMean } from "../suggest";
import { distroOption, JSON_OPTION, usualDistro } from "./shared";

const LOOKUP_DISTRO = distroOption("Show sources for this distro (default: this machine)");

export const stacks: Command = {
  name: "stacks",
  aliases: ["presets"],
  group: "Catalog",
  usage: "[stack] [options]",
  summary: "List the ready-made groups of apps, or show what is in one",
  options: { distro: LOOKUP_DISTRO, json: JSON_OPTION },
  examples: ["bootstack stacks", "bootstack stacks gaming --distro fedora", "bootstack plan base+gaming"],
  positionals: { min: 0, max: 1, kind: "stack" },
  async run({ positionals: [id], value, flag }) {
    const distro = usualDistro(value("distro"));
    const screen = screenOf();
    if (id === undefined) {
      if (flag("json")) {
        printJson(STACKS);
        return EXIT.ok;
      }
      const width = Math.max(...STACKS.map((stack) => stack.id.length)) + 2;
      for (const stack of STACKS) {
        const tallies = tallyPlan(createPlan(createProfile({ distro, stacks: [stack.id] })));
        screen.line(`${padEnd(screen.paint("bold", stack.id), width)}${stack.description}`);
        cellLines(screen, tallies, screen.width - width - 9).forEach((line, index) => {
          screen.line(`${" ".repeat(width)}${line}${index === 0 ? `  ${screen.paint("dim", plural(stack.apps.length, "app"))}` : ""}`);
        });
      }
      screen.line();
      legend(screen, tallyPlan(createPlan(createProfile({ distro, stacks: STACKS.map((stack) => stack.id) }))), { distro });
      note(`\nSources are for ${DISTROS[distro].name}. Combine stacks with +, as in: ${PROGRAM} plan base+gaming`);
      return EXIT.ok;
    }
    const stack = getStack(id.replace(/^(?:stack|preset):/, ""));
    if (!stack) throw new CliError(`There is no stack called "${id}"`, EXIT.failed, [...didYouMean(id, STACKS.map((entry) => entry.id)), `See them all with: ${PROGRAM} stacks`]);
    const plan = createPlan(createProfile({ distro, stacks: [stack.id] }));
    if (flag("json")) {
      printJson({ ...stack, distro, items: plan.items });
      return EXIT.ok;
    }
    title(screen, stack.name, `${stack.description}, ${plural(stack.apps.length, "app")}`);
    cellBar(screen, tallyPlan(plan));
    screen.line();
    const rows = plan.items.map(({ name, resolution, reason }): Row => ({
      mark: resolution ? sourceMark(screen, resolution.source) : marks().hollow,
      cells: [name, resolution ? sourceName(resolution.source, distro) : "not available", resolution ? resolution.packages.join(" ") : reason.text],
    }));
    grid(screen, rows, { styles: [undefined, undefined, "dim"] });
    note(`\nSources are for ${DISTROS[distro].name}. Use it with: ${PROGRAM} plan ${stack.id}`);
    return EXIT.ok;
  },
};

export const search: Command = {
  name: "search",
  aliases: ["list"],
  group: "Catalog",
  usage: "[words] [options]",
  summary: "Find apps by name, tag, description or package",
  options: { distro: LOOKUP_DISTRO, category: { short: "c", value: "category", help: `One of: ${CATEGORIES.map((category) => category.id).join(", ")}` }, json: JSON_OPTION },
  examples: ["bootstack search browser", "bootstack search --category gaming --distro arch"],
  positionals: { min: 0, max: 20, kind: "words" },
  async run({ positionals, value, flag }) {
    const distro = usualDistro(value("distro"));
    const category = value("category");
    const ids: readonly string[] = CATEGORIES.map((entry) => entry.id);
    if (category !== undefined && !ids.includes(category)) {
      throw new CliError(`Unknown category "${category}"`, EXIT.usage, [...didYouMean(category, ids), `Categories: ${ids.join(", ")}`]);
    }
    const apps = searchCatalog(positionals.join(" ")).filter((app) => category === undefined || app.category === category);
    if (flag("json")) {
      printJson(
        apps.map((app) => ({
          id: app.id,
          name: app.name,
          category: app.category,
          description: app.description,
          sources: sourcesFor(app, distro).map((source) => source.type),
        })),
      );
      return apps.length > 0 ? EXIT.ok : EXIT.failed;
    }
    if (apps.length === 0) {
      note(`Nothing in the catalog matches "${positionals.join(" ")}".`);
      for (const text of didYouMean(positionals.join(" "), CATALOG.map((app) => app.id))) note(`  ${text}`);
      return EXIT.failed;
    }
    const screen = screenOf();
    const { preferences } = createProfile();
    const rows = apps.map((app): Row => {
      const source = resolveApp({ id: app.id }, distro, preferences).resolution?.source;
      return { mark: source ? sourceMark(screen, source) : marks().hollow, cells: [app.id, source ? sourceName(source, distro) : "not available", app.description] };
    });
    grid(screen, rows, { indent: 0, styles: [undefined, undefined, "dim"], oneLine: true });
    note(`\n${plural(apps.length, "app")}, with sources for ${DISTROS[distro].name}.`);
    return EXIT.ok;
  },
};

export const info: Command = {
  name: "info",
  group: "Catalog",
  usage: "<app> [options]",
  summary: "Show every source of an app",
  options: { distro: LOOKUP_DISTRO, json: JSON_OPTION },
  examples: ["bootstack info docker", "bootstack info vscode --distro fedora"],
  positionals: { min: 1, max: 1, kind: "app" },
  async run({ positionals: [id = ""], value, flag }) {
    const distro = usualDistro(value("distro"));
    const app = getApp(id);
    if (!app) {
      const similar = [...new Set([...closest(id, CATALOG.map((entry) => entry.id)), ...searchCatalog(id).map((entry) => entry.id)])].slice(0, 5);
      throw new CliError(`"${id}" is not in the catalog`, EXIT.failed, similar.length > 0 ? [`Did you mean: ${similar.join(", ")}`] : []);
    }
    const sources = sourcesFor(app, distro);
    const resolved = resolveApp({ id }, distro, createProfile().preferences);
    if (flag("json")) {
      printJson({ ...app, distro, sources, resolved });
      return EXIT.ok;
    }
    const screen = screenOf();
    title(screen, app.name, app.description);
    screen.line(app.homepage);
    screen.line(`\n${screen.paint("bold", `Sources on ${DISTROS[distro].name}`)}`);
    if (sources.length === 0) screen.line("  None");
    const rows = sources.map((source): Row => {
      const used = source.type === resolved.resolution?.source;
      const packages = packageText(source, { fullAddress: true });
      return { mark: sourceMark(screen, source.type, used), cells: [sourceName(source.type, distro), source.caveat ? `${packages}\n${source.caveat}` : packages] };
    });
    grid(screen, rows, { styles: [undefined, "dim"] });
    if (sources.length > 0) {
      screen.line();
      grid(screen, [{ mark: resolved.resolution ? sourceMark(screen, resolved.resolution.source) : " ", cells: [resolved.reason.text] }]);
    }
    const text = noteFor(app, distro, resolved.resolution?.source);
    if (text) {
      screen.line();
      paragraph(screen, text, { indent: 2 });
    }
    return EXIT.ok;
  },
};

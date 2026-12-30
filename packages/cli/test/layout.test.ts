import { CATALOG, createPlan, createProfile, DISTRO_IDS, STACKS, type ProfileInput } from "@bootstack/core";
import { describe, expect, it, vi } from "vitest";
import { columnsOfNames, fold, grid, shortList, title, type Screen } from "../src/layout";
import { visibleWidth } from "../src/output";
import { printPlan } from "../src/plan-view";
import { closest, editDistance } from "../src/suggest";

// Commands to paste are never broken, and under vitest the program is a path deep inside node_modules.
vi.mock(import("../src/program"), async (original) => ({ ...(await original()), PROGRAM: "bootstack" }));

/** Collects what a terminal of a given width would show. */
function page(width: number, live = true) {
  const lines: string[] = [];
  const screen: Screen = { width, live, paint: (_, text) => text, line: (text = "") => void lines.push(...text.split("\n")) };
  return { screen, lines };
}

const everything: Partial<ProfileInput> = {
  name: "A setup with everything in it and a name as long as names are allowed to be",
  apps: CATALOG.map((app) => ({ id: app.id })),
  custom: [
    { manager: "native", name: "a-package-with-a-name-that-is-much-longer-than-what-fits-in-a-column-of-any-table-in-this-terminal" },
    { manager: "flatpak", name: "io.github.somebody.WithAVeryLongApplicationName" },
    { manager: "pacman", name: "only-arch" },
  ],
  steps: [
    { type: "group", name: "docker" },
    { type: "service", name: "my-daemon" },
    { type: "dotfiles", repo: "https://github.com/somebody/a-repository-with-a-rather-long-name-for-dotfiles" },
    { type: "command", name: "Set the name", run: `git config --global user.name ${"x".repeat(200)}`, unless: "git config --global user.name" },
  ],
};

describe("layout", () => {
  it.each(DISTRO_IDS)("keeps the plan of everything on %s inside the terminal", (distro) => {
    const profile = createProfile({ ...everything, distro });
    for (const width of [40, 80, 120]) {
      const { screen, lines } = page(width);
      printPlan(screen, profile, createPlan(profile));
      expect(lines.length).toBeGreaterThan(200);
      expect(lines.filter((line) => visibleWidth(line) > width)).toEqual([]);
    }
  });

  it("breaks long commands so that they can still be pasted", () => {
    const profile = createProfile({ distro: "arch", stacks: STACKS.map((stack) => stack.id), steps: [{ type: "command", run: "echo 'two  spaces and \"quotes\"' && true" }] });
    const plan = createPlan(profile);
    const { screen, lines } = page(80);
    printPlan(screen, profile, plan, { commands: true });
    const joined = lines.join("\n").replace(/ \\\n +/g, " ");
    const commands = plan.stages.flatMap((stage) => stage.tasks.flatMap((task) => task.actions)).flatMap((action) => (action.type === "run" ? [action.command] : []));
    for (const command of commands) expect(joined).toContain(`$ ${command}\n`);
  });

  it("aligns columns, cuts names and wraps the last column under itself", () => {
    const { screen, lines } = page(40);
    grid(screen, [{ mark: "■", cells: ["git", "one two three four five six seven"] }, { mark: "■", cells: ["a-name-that-is-far-too-long", "x"] }], { max: 12 });
    expect(lines).toEqual(["  ■ git           one two three four", "                  five six seven", "  ■ a-name-that…  x"]);
    const names = page(20);
    columnsOfNames(names.screen, ["a", "b", "c", "d", "e"], { mark: "■" });
    expect(names.lines).toEqual(["  ■ a  ■ c  ■ e", "  ■ b  ■ d"]);
  });

  it("breaks words that are wider than the line", () => {
    expect(fold("see https://example.org/a/b now", 10)).toEqual(["see", "https://ex", "ample.org/", "a/b now"]);
    expect(fold("", 10)).toEqual([""]);
    const { screen, lines } = page(40);
    title(screen, "Name", "facts that do not fit next to the name");
    expect(lines).toEqual(["Name", "facts that do not fit next to the name"]);
  });

  it("shortens lists only when that saves something", () => {
    expect(shortList(["a", "b", "c"], 2)).toBe("a, b, c");
    expect(shortList(["a", "b", "c", "d"], 2)).toBe("a, b and 2 more");
  });
});

describe("suggestions", () => {
  it("counts edits, and swapped letters as one", () => {
    expect(editDistance("plan", "plan")).toBe(0);
    expect(editDistance("pln", "plan")).toBe(1);
    expect(editDistance("lpan", "plan")).toBe(1);
    expect(editDistance("", "plan")).toBe(4);
    expect(editDistance("kitten", "sitting")).toBe(3);
  });

  it("only suggests what comes close", () => {
    const commands = ["plan", "apply", "scan", "share", "stacks"];
    expect(closest("pln", commands)).toEqual(["plan"]);
    expect(closest("aply", commands)).toEqual(["apply"]);
    expect(closest("sta", commands)).toContain("stacks");
    expect(closest("frobnicate", commands)).toEqual([]);
    expect(closest("", commands)).toEqual([]);
  });
});

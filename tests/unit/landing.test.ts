import { CATALOG, createPlan, createProfile, DISTRO_LIST } from "@bootstack/core";
import { describe, expect, it } from "vitest";
import { NOWHERE, wall } from "../../lib/landing";

describe("what the landing page shows", () => {
  const { categories, distros } = wall();
  const apps = categories.flatMap((category) => category.apps);

  it("has every app of the catalog once, with a source per distro", () => {
    expect(apps.map((app) => app.id).sort()).toEqual(CATALOG.map((app) => app.id).sort());
    for (const app of apps) {
      expect(app.sources).toHaveLength(DISTRO_LIST.length);
      expect([1, DISTRO_LIST.length]).toContain(app.packages.length);
    }
  });

  it("counts what the squares show", () => {
    for (const [index, distro] of distros.entries()) {
      const shown = apps.filter((app) => app.sources[index] !== NOWHERE).length;
      expect(distro.counts.reduce((sum, entry) => sum + entry.count, 0)).toBe(shown);
    }
  });

  // The page shows short commands. They have to be the start of what the script really runs.
  describe.each(DISTRO_LIST.map(({ id }, index) => [id, index] as const))("the commands on %s", (distro, index) => {
    it.each([
      ["the whole catalog", CATALOG.map(({ id }) => id)],
      ["the example", ["firefox", "git", "docker", "vscode", "nodejs", "spotify", "discord", "steam", "starship"]],
      ["two apps", ["git", "nvm"]],
    ])("are those of a real plan with %s", (_, chosen) => {
      const plan = createPlan(createProfile({ distro, apps: chosen.map((id) => ({ id })) }));
      let checked = 0;
      for (const { id, key, resolution } of plan.items) {
        if (!resolution) continue;
        const app = apps.find((entry) => entry.id === id);
        const short = distros[index]?.commands[app?.sources[index] ?? ""]?.split(" ") ?? [];
        expect(short.length).toBeGreaterThan(0);
        const name = resolution.source === "script" ? `${id}.sh` : (resolution.packages[0] ?? "");
        const commands = plan.stages.flatMap((stage) => stage.tasks.filter((task) => stage.id === resolution.source && task.items.includes(key)).flatMap((task) => task.actions.flatMap((action) => (action.type === "run" ? [action.command.split(" ")] : []))));
        const real = commands.find((words) => words[0] !== "curl" && words.includes(name));
        expect(real, `${id} on ${distro}`).toBeDefined();
        // Every word of it, in the same order, and before the name of the package.
        let from = 0;
        for (const word of short) {
          const at = real?.indexOf(word, from) ?? -1;
          expect(at, `"${word}" in "${real?.slice(0, 12).join(" ")}"`).toBeGreaterThanOrEqual(from);
          from = at + 1;
        }
        expect(real?.indexOf(name)).toBeGreaterThanOrEqual(from);
        checked += 1;
      }
      expect(checked).toBeGreaterThan(0);
    });
  });
});

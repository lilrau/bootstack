import { CATALOG, DISTRO_LIST } from "@bootstack/core";
import { describe, expect, it } from "vitest";
import { migration, NOWHERE, samplePlan, wall } from "../../lib/landing";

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

  it("moves the example machine without losing an app", () => {
    const { apps: moved, system, to } = migration();
    expect(moved.find((app) => app.id === "fd")).toMatchObject({ before: "fd", after: "fd-find" });
    expect(moved.find((app) => app.id === "docker")).toMatchObject({ before: "docker" });
    expect(to).toBe(moved.length);
    expect(system).toEqual(["base", "linux", "yay"]);
  });

  it("shows a plan with all its kinds of stages", () => {
    expect(samplePlan().stages.map((stage) => stage.id)).toEqual(["machine", "repositories", "native", "vendor", "flatpak", "script", "setup"]);
  });
});

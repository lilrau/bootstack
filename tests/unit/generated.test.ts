import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CATALOG, profileJsonSchema } from "@bootstack/core";
import icons from "../../lib/brand-icons.generated.json";

describe("generated files are up to date", () => {
  it("JSON Schema (pnpm schema)", () => {
    expect(JSON.parse(readFileSync("public/schema/profile.v1.json", "utf8"))).toEqual(profileJsonSchema());
  });

  it("brand icons (pnpm icons)", () => {
    const check = spawnSync("node", ["scripts/build-brand-icons.mjs", "--check"], { encoding: "utf8" });
    expect(check.stderr).toBe("");
    expect(check.status).toBe(0);
  });

  it("every icon exists in the sprite and belongs to an app", () => {
    const sprite = readFileSync("public/brand-icons.svg", "utf8");
    const ids = new Set(CATALOG.map((app) => app.id));
    for (const [id, icon] of Object.entries({ ...icons.apps, ...icons.distros })) {
      expect(sprite).toContain(`<symbol id="${icon.symbol}"`);
      if (id in icons.apps) expect(ids).toContain(id);
    }
  });

  it("the site publishes the current CLI", () => {
    expect(existsSync("public/cli/bootstack.mjs")).toBe(true);
    expect(readFileSync("public/cli/bootstack.mjs", "utf8")).toBe(readFileSync("packages/cli/dist/bootstack.mjs", "utf8"));
  });
});

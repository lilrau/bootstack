import { appSearch, CATALOG, DISTRO_LIST, distroSearch, searchCatalog, searchEntry } from "@bootstack/core";
import { describe, expect, it } from "vitest";
import { searchPalette, withoutVerb, type PaletteEntry } from "../../lib/palette";

const entry = (id: string, group: string, names: readonly [string, ...string[]], tags: readonly string[]): PaletteEntry => ({ id, group, label: names[0], search: searchEntry({ names, tags, packages: [], about: "" }) });
const copy = entry("copy", "Actions", ["Copy script"], ["sh", "bash", "clipboard"]);
const entries: PaletteEntry[] = [
  copy,
  entry("group", "Actions", ["Join a group"], ["docker", "without", "sudo"]),
  ...DISTRO_LIST.map((distro) => ({ id: `distro:${distro.id}`, group: "Switch distro", label: distro.name, search: distroSearch(distro) })),
  ...CATALOG.map((app) => ({ id: `app:${app.id}`, group: "Apps", label: app.name, search: appSearch(app) })),
];
const first = (query: string) => searchPalette(query, entries)[0]?.entries[0]?.id;

describe("command palette search", () => {
  it.each([
    ["Pop!_OS", "ubuntu"],
    ["pop os", "ubuntu"],
    ["Zorin OS", "ubuntu"],
    ["mint", "ubuntu"],
    ["kde neon", "ubuntu"],
    ["MX Linux", "debian"],
    ["Raspberry Pi OS", "debian"],
    ["CentOS Stream", "rhel"],
    ["red hat", "rhel"],
    ["rocky linux", "rhel"],
    ["tumbleweed", "opensuse"],
    ["postmarketOS", "alpine"],
  ])("knows a distro by the name %s", (query, distro) => {
    expect(first(query)).toBe(`distro:${distro}`);
  });

  it.each(["fd-find", "docker.io", "firefox-esr", "system monitor", "photo editor"])('finds the same app for "%s" as the catalog', (query) => {
    const [app] = searchCatalog(query);
    expect(app).toBeDefined();
    expect(searchPalette(query, entries).find(({ group }) => group === "Apps")?.entries[0]?.id).toBe(`app:${app?.id}`);
  });

  it("puts what people mean first", () => {
    expect(first("fire")).toBe("app:firefox");
    expect(first("copy")).toBe("copy");
    expect(first("copy scr")).toBe("copy");
    expect(first("nobara")).toBe("distro:fedora");
    expect(first("DOCKER")).toBe("app:docker");
    expect(first("vscode")).toBe("app:vscode");
    expect(first("ms edge")).toBe("app:edge");
    // Both editors are what someone may mean.
    expect(searchPalette("vsc", entries)[0]?.entries.slice(0, 2).map((entry) => entry.id).sort()).toEqual(["app:vscode", "app:vscodium"]);
  });

  it("understands whole phrases, such as the ones in its own field", () => {
    expect(first("copy the script")).toBe("copy");
    for (const query of ["switch to fedora", "use fedora"]) expect(first(query), query).toBe("distro:fedora");
    for (const query of ["switch distro", "change the distro"]) expect(searchPalette(query, entries).map(({ group, entries: found }) => `${group}: ${found.length}`), query).toEqual([`Switch distro: ${DISTRO_LIST.length}`]);
    for (const query of ["install ripgrep", "add ripgrep", "Install  ripgrep"]) expect(first(query), query).toBe("app:ripgrep");
    for (const query of ["vs code", "add vs code", "VS Code"]) expect(first(query), query).toBe("app:vscode");
    expect(withoutVerb("install foo-bin")).toBe("foo-bin");
    expect(withoutVerb(" install ")).toBe("install");
  });

  it("finds every app by its exact name", () => {
    for (const app of CATALOG) expect(searchPalette(app.name, entries)[0]?.entries[0]?.label, app.name).toBe(app.name);
  });

  it("needs every word, and gives up on nonsense", () => {
    expect(searchPalette("copy docker", [copy])).toEqual([]);
    expect(searchPalette("zzzz", entries)).toEqual([]);
  });

  it("keeps the given order without a query, shows each group once and stops at the limit", () => {
    const groups = searchPalette("", entries, 12);
    expect(groups.map((group) => group.group)).toEqual(["Actions", "Switch distro", "Apps"]);
    expect(groups.flatMap((group) => group.entries)).toHaveLength(12);
    const names = searchPalette("d", entries).map((group) => group.group);
    expect(new Set(names).size).toBe(names.length);
  });
});

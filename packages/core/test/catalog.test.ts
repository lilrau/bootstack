import { describe, expect, it } from "vitest";
import {
  CATALOG,
  CATEGORIES,
  DISTRO_IDS,
  DISTRO_LIST,
  DISTROS,
  EXTRA_REPOS,
  getApp,
  packageText,
  STACKS,
  searchCatalog,
  SERVICES,
  SOURCE_LABELS,
  SOURCE_PLACES,
  SOURCE_TYPES,
  sourceName,
  sourcePlace,
  sourcesFor,
  VENDOR_REPOS,
} from "../src";
import { CONFLICTS } from "../src/catalog/conflicts";
import { customPackageError } from "../src/schema";
import verification from "../src/catalog/verification.json";

const native: Record<string, readonly string[]> = verification.native;
const vendor: Record<string, readonly string[]> = verification.vendor;

describe("catalog integrity", () => {
  it("has unique, well-formed IDs and complete metadata", () => {
    expect(new Set(CATALOG.map((app) => app.id)).size).toBe(CATALOG.length);
    expect(new Set(CATALOG.map((app) => app.name)).size).toBe(CATALOG.length);
    for (const app of CATALOG) {
      expect(app.id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
      expect(app.description.length, app.id).toBeGreaterThan(5);
      expect(app.description, app.id).not.toMatch(/\.$/);
      expect(app.homepage, app.id).toMatch(/^https:\/\//);
      expect(app.tags.length, app.id).toBeGreaterThan(0);
    }
  });

  it("fills every category", () => {
    for (const category of CATEGORIES) {
      expect(CATALOG.filter((app) => app.category === category.id).length, category.id).toBeGreaterThanOrEqual(5);
    }
  });

  it("only uses package names verified against the real indexes", () => {
    for (const app of CATALOG) {
      for (const id of DISTRO_IDS) {
        for (const name of app.native?.[id]?.packages ?? []) {
          expect(native[id], `${app.id} on ${id}: run "pnpm catalog:verify" after changing the catalog`).toContain(name);
        }
        if (app.vendor?.distros.includes(id)) {
          for (const name of app.vendor.packages) expect(vendor[id], `${app.id} on ${id}`).toContain(name);
        }
      }
      if (app.flatpak) expect(verification.flatpak).toContain(app.flatpak);
      if (app.snap) expect(verification.snap).toContain(app.snap.name);
      if (app.script) expect(verification.scripts).toContain(app.script.url);
      for (const name of app.aur ?? []) expect(verification.aur).toContain(name);
    }
  });

  it("was verified against every release it claims to support", () => {
    const releases = DISTRO_LIST.flatMap((distro) => distro.releases);
    expect(Object.keys(verification.releases).sort()).toEqual([...releases].sort());
  });

  it("only uses names that are safe to pass to a shell", () => {
    for (const app of CATALOG) {
      for (const id of DISTRO_IDS) {
        for (const source of sourcesFor(app, id)) {
          for (const name of source.packages) {
            expect(customPackageError(source.type === "flatpak" ? "flatpak" : "native", name), `${app.id}: ${name}`).toBeNull();
          }
        }
      }
    }
  });

  it("never lets two apps claim the same main package", () => {
    for (const id of DISTRO_IDS) {
      const owners = new Map<string, string>();
      for (const app of CATALOG) {
        for (const source of sourcesFor(app, id)) {
          const key = `${source.type}:${source.packages[0]}`;
          expect(owners.get(key), `${key} on ${id}`).toBeUndefined();
          owners.set(key, app.id);
        }
      }
    }
  });

  it("points to vendor and extra repositories that exist for the distro", () => {
    for (const app of CATALOG) {
      for (const [id, spec] of Object.entries(app.native ?? {})) {
        if (spec.extraRepo) expect(EXTRA_REPOS[spec.extraRepo].distro, app.id).toBe(id);
      }
      for (const id of app.vendor?.distros ?? []) {
        const repo = VENDOR_REPOS.get(app.vendor?.repo ?? "");
        const entry = id === "debian" || id === "ubuntu" ? repo?.apt?.[id] : repo?.rpm?.[id as "fedora"];
        expect(entry, `${app.id} on ${id}`).toBeDefined();
      }
    }
  });

  it("can install every app somewhere, and most apps on every desktop distro", () => {
    for (const app of CATALOG) {
      expect(DISTRO_IDS.some((id) => sourcesFor(app, id).length > 0), app.id).toBe(true);
    }
    for (const id of ["debian", "ubuntu", "arch", "fedora", "opensuse"] as const) {
      const covered = CATALOG.filter((app) => sourcesFor(app, id).length > 0).length / CATALOG.length;
      expect(covered, id).toBeGreaterThan(0.93);
    }
  });

  it("only offers sources the distro supports", () => {
    for (const app of CATALOG) {
      for (const id of DISTRO_IDS) {
        const types = sourcesFor(app, id).map((source) => source.type);
        expect(new Set(types).size).toBe(types.length);
        if (id !== "arch") expect(types).not.toContain("aur");
        if (!DISTROS[id].snap.supported) expect(types).not.toContain("snap");
        if (app.script?.excludes?.includes(id)) expect(types).not.toContain("script");
      }
    }
  });
});

describe("the words for sources", () => {
  it("name the distro where it is known", () => {
    expect(SOURCE_TYPES.map((source) => sourceName(source, "fedora"))).toEqual(["Fedora repositories", "Vendor repository", "Flathub", "AUR", "Snap Store", "Official script"]);
    expect(SOURCE_TYPES.map((source) => sourcePlace(source, "arch"))).toEqual(["the Arch repositories", "the vendor repository", "Flathub", "the AUR", "the Snap Store", "the official script"]);
  });

  it("are the same in a sentence as on their own", () => {
    const inSentence = (name: string) => [name, `the ${name}`].map((text) => text.toLowerCase());
    for (const source of SOURCE_TYPES) {
      expect(inSentence(SOURCE_LABELS[source])).toContain(SOURCE_PLACES[source].toLowerCase());
      for (const distro of DISTRO_IDS) expect(inSentence(sourceName(source, distro))).toContain(sourcePlace(source, distro).toLowerCase());
    }
  });

  it("say what gets installed, and where a script comes from", () => {
    expect(packageText({ packages: ["docker-ce", "docker-ce-cli"] })).toBe("docker-ce docker-ce-cli");
    const nvm = getApp("nvm");
    const script = nvm && sourcesFor(nvm, "debian").find((source) => source.type === "script");
    if (!script) throw new Error("nvm has no script");
    expect(packageText(script)).toBe("raw.githubusercontent.com");
    expect(packageText(script, { fullAddress: true })).toMatch(/^https:\/\/raw\.githubusercontent\.com\/nvm-sh\/nvm\/.+\/install\.sh$/);
  });
});

describe("aliases", () => {
  it("name no package that another app installs on the same kind of system", () => {
    for (const distro of DISTRO_IDS) {
      const owners = new Map(CATALOG.flatMap((app) => sourcesFor(app, distro).flatMap((source) => (source.type === "native" || source.type === "vendor" || source.type === "aur" ? source.packages.map((name) => [name, app.id] as const) : []))));
      for (const app of CATALOG) for (const alias of app.aliases ?? []) expect(owners.get(alias) ?? app.id, `${alias} on ${distro}`).toBe(app.id);
    }
  });

  it("belong to one app each", () => {
    const aliases = CATALOG.flatMap((app) => app.aliases ?? []);
    expect(aliases.filter((alias, index) => aliases.indexOf(alias) !== index)).toEqual([]);
  });
});

// These tables may be empty: what is in them has to fit the catalog.
describe("services and conflicts", () => {
  it("describe apps of the catalog on distros that install them", () => {
    for (const service of SERVICES) {
      const app = getApp(service.app);
      expect(app, service.id).toBeDefined();
      for (const distro of DISTRO_IDS) {
        if (service.units[distro] !== undefined) expect(service.units[distro], service.id).toMatch(/^[A-Za-z0-9_][\w@.:-]*$/);
        if (service.automatic.includes(distro) || service.init?.[distro]) expect(service.units[distro], `${service.id} on ${distro}`).toBeDefined();
      }
    }
    expect(new Set(SERVICES.map((service) => service.id)).size).toBe(SERVICES.length);
  });

  it("name two different apps that can meet on the distro, once", () => {
    const seen = new Set<string>();
    for (const { a, b, distros, why } of CONFLICTS) {
      expect(a).not.toBe(b);
      expect(distros.length, `${a} and ${b}`).toBeGreaterThan(0);
      expect(why, `${a} and ${b}`).toMatch(/^[A-Z][^!]{10,}$/);
      for (const distro of distros) {
        for (const id of [a, b]) expect(sourcesFor(getApp(id) ?? { ...CATALOG[0], id } as (typeof CATALOG)[number], distro).length, `${id} on ${distro}`).toBeGreaterThan(0);
        const pair = `${[a, b].sort().join()} ${distro}`;
        expect(seen.has(pair), pair).toBe(false);
        seen.add(pair);
      }
    }
  });
});

describe("presets", () => {
  it("only reference catalog apps, once each", () => {
    expect(new Set(STACKS.map((stack) => stack.id)).size).toBe(STACKS.length);
    for (const stack of STACKS) {
      expect(new Set(stack.apps).size).toBe(stack.apps.length);
      for (const id of stack.apps) expect(getApp(id), `${stack.id}: ${id}`).toBeDefined();
    }
  });
});

describe("search", () => {
  const ids = (query: string) => searchCatalog(query).map((app) => app.id);

  it("finds apps by name, tag, description and package name", () => {
    expect(ids("firefox")[0]).toBe("firefox");
    expect(ids("photoshop")).toContain("gimp");
    expect(ids("com.valvesoftware")).toEqual(["steam"]);
    expect(ids("fd-find")).toContain("fd");
    expect(ids("whatsapp")).toContain("zapzap");
  });

  it("ignores case and accents and needs every word to match", () => {
    expect(ids("DEJA dup")).toContain("deja-dup");
    expect(ids("video editor")).toContain("kdenlive");
    expect(ids("video nonexistentword")).toEqual([]);
  });

  it("puts an app first when somebody types its name or ID", () => {
    for (const app of CATALOG) {
      expect(ids(app.name)[0], app.name).toBe(app.id);
      expect(ids(app.id)[0], app.id).toBe(app.id);
    }
  });

  it.each([
    ["chrome", "chrome"],
    ["google chrome", "chrome"],
    ["firefox", "firefox"],
    ["brave browser", "brave"],
    ["edge", "edge"],
    ["ms edge", "edge"],
    ["ms office", "libreoffice"],
    ["photo editor", "gimp"],
    ["image editor", "gimp"],
    ["audio editor", "audacity"],
    ["video editor", "kdenlive"],
    ["screen recorder", "obs-studio"],
    ["email client", "thunderbird"],
    ["terminal", "alacritty"],
    ["vscode", "vscode"],
    ["vs code", "vscode"],
    ["VS-Code", "vscode"],
    ["visual studio", "vscode"],
    ["code", "vscode"],
    ["vs codium", "vscodium"],
    ["discord", "discord"],
    ["spotify", "spotify"],
    ["steam", "steam"],
    ["docker", "docker"],
    ["docker compose", "docker"],
    ["node", "nodejs"],
    ["node js", "nodejs"],
    ["node.js", "nodejs"],
    ["npm", "nodejs"],
    ["python3", "python"],
    ["pip", "python"],
    ["git", "git"],
    ["git hub", "github-cli"],
    ["vlc media player", "vlc"],
    ["obs", "obs-studio"],
    ["libre office", "libreoffice"],
    ["libre office writer", "libreoffice"],
    ["slack", "slack"],
    ["telegram desktop", "telegram"],
    ["whatsapp", "zapzap"],
    ["whats app", "zapzap"],
    ["zoom", "zoom"],
    ["teams", "teams-for-linux"],
    ["ms teams", "teams-for-linux"],
    ["microsoft teams", "teams-for-linux"],
    ["vi", "vim"],
    ["neo vim", "neovim"],
    ["nvim", "neovim"],
    ["post gres", "postgresql"],
    ["postgres", "postgresql"],
    ["my sql", "mariadb"],
    ["mongo db", "mongodb-compass"],
    ["virtual box", "virtualbox"],
    ["one password", "1password"],
    ["key pass", "keepassxc"],
    ["7zip", "archive-tools"],
    ["dot net", "dotnet"],
    [".net", "dotnet"],
    ["kube ctl", "kubectl"],
    ["qbit torrent", "qbittorrent"],
    ["photo shop", "gimp"],
    ["c++", "build-tools"],
    ["ssh", "openssh-server"],
    ["backup", "deja-dup"],
  ])("puts the app people mean by %j first", (query, id) => {
    expect(ids(query)[0]).toBe(id);
  });

  it("offers the app while its name is being typed", () => {
    for (const [name, id, from] of [["vs code", "vscode", 2], ["firefox", "firefox", 3], ["libre office", "libreoffice", 7], ["node js", "nodejs", 3], ["obsidian", "obsidian", 4]] as const) {
      for (let length = from; length <= name.length; length += 1) expect(ids(name.slice(0, length))[0], name.slice(0, length)).toBe(id);
    }
  });

  it("ranks what an app is called above what is said about it", () => {
    const mentioned = CATALOG.filter((app) => /docker/i.test(app.description) && !/docker/i.test([app.name, app.id, ...app.tags].join(" "))).map((app) => app.id);
    const found = ids("docker");
    const named = found.filter((id) => !mentioned.includes(id));
    expect(found.slice(0, named.length)).toEqual(named);
    // Two words side by side are no word of their own.
    expect(ids("medi")).not.toContain("gnome-disks");
  });

  it("has no search name that another app is known by", () => {
    for (const app of CATALOG) for (const name of app.searchNames ?? []) expect(ids(name)[0], name).toBe(app.id);
  });

  it("copes with symbols, long text and patterns", () => {
    for (const query of ["(", "[a-z", "\\", ".*", "$^", "x".repeat(5000)]) expect(() => ids(query)).not.toThrow();
    expect(ids(".*")).toEqual([]);
  });

  it("returns the whole catalog for an empty query", () => {
    expect(ids("  ")).toHaveLength(CATALOG.length);
  });
});

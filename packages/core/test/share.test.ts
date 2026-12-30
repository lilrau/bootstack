import { createHash } from "node:crypto";
import { deflateSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import {
  buildShareUrl,
  CATALOG,
  compactProfile,
  createProfile,
  decodeProfile,
  encodeProfile,
  LIMITS,
  LONG_LINK_LENGTH,
  sameSetup,
  shareTokenFrom,
  STACKS,
  withoutCommands,
  type Profile,
} from "../src";
import { DICTIONARY_2 } from "../src/share-dictionary";
import { createRandom, randomProfiles } from "./random";

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
/** Encoding 1, as the first version wrote it: no dictionary, and the whole profile. */
const encode1 = (value: unknown) => `1.${base64(deflateSync(strToU8(JSON.stringify(value)), { level: 9 }))}`;
/** Encoding 2: a checksum of the compressed bytes in front of them. */
function seal(bytes: Uint8Array): Uint8Array {
  let hash = 2166136261n;
  for (const byte of bytes) hash = ((hash ^ BigInt(byte)) * 16777619n) & 0xffffffffn;
  const folded = (hash >> 16n) ^ (hash & 0xffffn);
  return Uint8Array.from([Number(folded >> 8n), Number(folded & 0xffn), ...bytes]);
}
const encode2 = (value: unknown) => `2.${base64(seal(deflateSync(strToU8(JSON.stringify(value)), { level: 9, dictionary: strToU8(DICTIONARY_2) })))}`;
const opened = (token: string): Profile => {
  const result = decodeProfile(token);
  if (!result.ok) throw new Error(result.errors.map((issue) => issue.message).join());
  return result.profile;
};
const messages = (token: string) => {
  const result = decodeProfile(token);
  return result.ok ? [] : result.errors.map((issue) => issue.message);
};
const DAMAGED = "The share link is incomplete or damaged. Ask for it again and copy the whole link";
const PROFILES = randomProfiles(300, 8);

describe("encoding 2", () => {
  it("brings back everything but the commands", () => {
    for (const profile of PROFILES) {
      const token = encodeProfile(profile);
      expect(token).toMatch(/^2\.[\w-]+$/);
      expect(opened(token)).toEqual(withoutCommands(profile).profile);
      expect(encodeProfile(opened(token))).toBe(token);
    }
  });

  it("notices one wrong or missing character instead of opening another setup", () => {
    const token = encodeProfile(createProfile({ distro: "fedora", stacks: ["gaming"], apps: [{ id: "docker" }, { id: "vlc", source: "flatpak" }] }));
    for (let index = 2; index < token.length - 1; index += 1) {
      for (const letter of "AZaz09-_") {
        if (letter !== token[index]) expect(messages(token.slice(0, index) + letter + token.slice(index + 1)), `${letter} at ${index}`).toEqual([DAMAGED]);
      }
      expect(messages(token.slice(0, index)), `cut at ${index}`).toEqual([DAMAGED]);
    }
  });

  it("has a dictionary that never changes", () => {
    // Both ends of a link need the same text: with one character changed, every
    // link shared so far opens as a different setup or not at all. If this
    // fails, undo the change to DICTIONARY_2 and add an encoding 3 instead.
    expect(createHash("sha256").update(DICTIONARY_2).digest("hex")).toBe("2a8b641f85b3230060451cd4b72914eda9c688549e5d400bce1c720902adb844");
  });

  it("opens links that were made before today", () => {
    // Written down once. A change to the dictionary or to the format shows here first.
    expect(opened("2.RerDqsEHOAYNzLYYHkaKapSIhUYlRtIANcSwjdPF1gIA")).toEqual(
      createProfile({ name: "Laptop", distro: "arch", stacks: ["full-stack", "gaming"], apps: [{ id: "vlc", source: "flatpak" }] }),
    );
  });
});

describe("encoding 1", () => {
  const old = {
    version: 1,
    name: "Máquina do trabalho 🐧",
    createdAt: "2025-12-01T10:00:00.000Z",
    distro: "fedora",
    preferences: { sources: ["native", "vendor", "flatpak", "aur", "snap", "script"], aurHelper: "auto" },
    apps: [{ id: "git" }, { id: "vlc", source: "flatpak" }],
    custom: [{ manager: "snap", name: "hello-world", classic: true }],
  };

  it("still opens", () => {
    expect(opened(encode1(old))).toEqual({ ...old, stacks: [], exclude: [], steps: [] });
  });

  it("does not try the dictionary on a link that says it has none", () => {
    expect(messages(encodeProfile(createProfile({ apps: [{ id: "git" }] })).replace(/^2/, "1"))).toEqual([DAMAGED]);
  });
});

describe("commands", () => {
  const command = { type: "command" as const, run: "rm -rf ~", root: true };
  const profile = createProfile({ steps: [command, { type: "group", name: "docker" }, { ...command, run: "true", unless: "false", name: "Harmless" }] });

  it("never get into a link", () => {
    const token = encodeProfile(profile);
    expect(opened(token).steps).toEqual([{ type: "group", name: "docker" }]);
    expect(token).toBe(encodeProfile(withoutCommands(profile).profile));
    expect(profile.steps).toHaveLength(3);
  });

  it.each([["1", encode1], ["2", encode2]])("never get out of a handmade link with encoding %s", (_name, encode) => {
    const result = decodeProfile(encode(compactProfile(profile)));
    expect(result).toMatchObject({ ok: true, profile: { steps: [{ type: "group", name: "docker" }] }, warnings: [{ path: "steps", message: "Left out 2 commands: links may not run code" }] });
    const one = decodeProfile(encode({ version: 1, distro: "arch", apps: [{ id: "nope" }], steps: [command] }));
    expect(one).toMatchObject({ ok: true, profile: { steps: [] }, warnings: [{ path: "apps[0].id" }, { message: "Left out a command: links may not run code" }] });
  });

  it("are not the only way to run code: chezmoi runs the scripts of its repository", () => {
    const dotfiles = (method: "chezmoi" | "stow") => ({ type: "dotfiles" as const, repo: "https://example.com/you/dotfiles", method });
    const mixed = createProfile({ steps: [dotfiles("chezmoi"), dotfiles("stow"), { type: "command", run: "true" }] });
    expect(withoutCommands(mixed)).toMatchObject({ profile: { steps: [dotfiles("stow")] }, removed: "a command and the chezmoi dotfiles" });
    const result = decodeProfile(encode2(compactProfile(createProfile({ steps: [dotfiles("chezmoi")] }))));
    expect(result).toMatchObject({ ok: true, profile: { steps: [] }, warnings: [{ path: "steps", message: "Left out the chezmoi dotfiles: links may not run code" }] });
  });

  it("leaves a setup without commands as it is", () => {
    const clean = createProfile({ steps: [{ type: "group", name: "docker" }] });
    expect(withoutCommands(clean)).toEqual({ profile: clean, removed: null });
    expect(withoutCommands(clean).profile).toBe(clean);
  });
});

describe("bad links", () => {
  const token = encodeProfile(createProfile({ name: "Laptop", stacks: ["full-stack"], custom: [{ manager: "apt", name: "cowsay" }], apps: [{ id: "vlc", source: "flatpak" }] }));

  it("notices a cut at any place", () => {
    for (let length = 0; length < token.length; length += 1) expect(messages(token.slice(0, length)), `cut at ${length}`).toEqual([DAMAGED]);
  });

  it("never throws and never lets an invalid setup through, whatever is damaged", () => {
    const random = createRandom(9);
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_%=.# \u00e9";
    for (let round = 0; round < 3000; round += 1) {
      const text = [...token];
      for (let change = 0; change <= random.below(3); change += 1) text[random.below(text.length)] = alphabet.charAt(random.below(alphabet.length));
      const result = decodeProfile(text.join(""));
      if (result.ok) expect(decodeProfile(encodeProfile(result.profile))).toMatchObject({ ok: true });
      else expect(result.errors.length).toBeGreaterThan(0);
    }
  });

  it("tells a newer link from nonsense", () => {
    expect(messages("3.abc")).toEqual(["The share link was made by a newer BootStack. Update BootStack to open it"]);
    expect(messages("12.abc")).toEqual(["The share link was made by a newer BootStack. Update BootStack to open it"]);
    for (const text of ["", ".", "2", "2.", ".2", "x.abc", "-1.abc", "1e0.abc", "2.%%%", "2.AAAA", "null"]) expect(messages(text), text).toEqual([DAMAGED]);
  });

  it("checks the setup inside like any other", () => {
    expect(messages(encode2([]))).toEqual(["A BootStack profile must be a JSON object"]);
    expect(messages(encode2({ version: 1, distro: "arch", custom: [{ manager: "apt", name: "x; id" }] }))[0]).toContain("Use only letters");
    expect(messages(encode2({ version: 2, distro: "arch" }))[0]).toContain("Update BootStack");
  });

  it.each([["1", undefined], ["2", strToU8(DICTIONARY_2)]] as const)("stops a decompression bomb early with encoding %s", (encoding, dictionary) => {
    const bomb = deflateSync(strToU8(" ".repeat(60_000_000)), { level: 9, ...(dictionary ? { dictionary } : {}) });
    expect(bomb.length).toBeLessThan(100_000);
    const start = performance.now();
    expect(messages(`${encoding}.${base64(encoding === "2" ? seal(bomb) : bomb)}`)).toEqual([DAMAGED]);
    expect(performance.now() - start).toBeLessThan(1500);
    // Right above the limit is as wrong as far above it.
    expect(messages(encode2(" ".repeat(LIMITS.bytes)))).toEqual([DAMAGED]);
  });
});

describe("the address", () => {
  it("has the setup only after the #", () => {
    for (const profile of PROFILES.slice(0, 50)) {
      const url = new URL(buildShareUrl(profile, "https://example.com/some/page?x=1#y"));
      expect([url.origin, url.pathname, url.search]).toEqual(["https://example.com", "/dashboard", ""]);
      expect(sameSetup(opened(shareTokenFrom(url.href) ?? ""), withoutCommands(profile).profile)).toBe(true);
    }
  });

  it("can be read with the text around it", () => {
    for (const text of ["#setup=2.a-b_c", "https://x.y/dashboard#setup=2.a-b_c", "(https://x.y/dashboard#setup=2.a-b_c).", "<https://x.y/#a=b&setup=2.a-b_c&c=d>", "My setup: https://x.y/#setup=2.a-b_c, enjoy", "https://x.y/#setup=2.a-b_c\n"]) {
      expect(shareTokenFrom(text), text).toBe("2.a-b_c");
    }
    for (const text of ["", "setup=2.abc", "https://x.y/?setup=2.abc", "#other=2.abc"]) expect(shareTokenFrom(text), text).toBeNull();
    // Still a setup link, so it is reported as damaged instead of being ignored.
    expect(shareTokenFrom("#setup=%%%")).toBe("%%%");
  });

  it("stays short enough to paste", () => {
    const length = (profile: Profile) => buildShareUrl(profile).length;
    expect(length(createProfile({ stacks: STACKS.map((stack) => stack.id) }))).toBeLessThan(120);
    expect(length(createProfile({ name: "Laptop", distro: "arch", stacks: ["terminal"], apps: [{ id: "vlc", source: "flatpak" }] }))).toBeLessThan(120);
    // The whole catalog, every app pinned.
    expect(length(createProfile({ apps: CATALOG.map((app) => ({ id: app.id, source: "flatpak" })) }))).toBeLessThan(2500);
    // A real machine: two stacks, a few pins, eighty packages outside the catalog and some steps.
    const packages = Array.from({ length: 80 }, (_, index) => ({ manager: "apt" as const, name: `${["lib", "python3-", "fonts-", "gir1.2-"][index % 4]}${(index * 7919).toString(36)}-dev` }));
    const machine = createProfile({ name: "Workstation", stacks: ["full-stack", "terminal"], exclude: ["firefox"], apps: [{ id: "vlc", source: "flatpak" }], custom: packages, steps: [{ type: "shell", shell: "zsh" }, { type: "service", name: "docker" }] });
    expect(length(machine)).toBeLessThan(LONG_LINK_LENGTH / 3);
  });
});

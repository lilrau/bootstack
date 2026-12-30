import {
  buildScan,
  CATALOG,
  createPlan,
  createProfile,
  DISTRO_IDS,
  previewStack,
  readLink,
  STACKS,
  type DistroId,
  type MachineState,
  type ProfileInput,
} from "@bootstack/core";
import process from "node:process";
import { describe, expect, it } from "vitest";
import { visibleWidth } from "../src/output";
import { PROGRAM } from "../src/program";
import { detailsOf } from "../src/tui/details";
import { focusedRow, rowsOf } from "../src/tui/rows";
import { askedAbout, initialState, planOf, wholePlan, type Effect, type Event, type Found, type State } from "../src/tui/state";
import { start, update } from "../src/tui/update";
import { render, type Screen } from "../src/tui/view";

const WEB_URL = "https://bootstack.test";

/** Drives the app the way the runtime does, without a terminal. */
class App {
  state: State;
  effects: Effect[];

  constructor({ size = [100, 30], path = null, machine = null, notices = [], ...setup }: Partial<ProfileInput> & { size?: [number, number]; path?: string | null; machine?: DistroId | null; notices?: string[] } = {}) {
    const profile = createProfile({ distro: "arch", ...setup });
    const first = start(initialState({ profile, path, machine, notices, webUrl: WEB_URL, size: { columns: size[0], rows: size[1] } }));
    this.state = first.state;
    this.effects = [...first.effects];
  }

  send(event: Event): this {
    const { state, effects } = update(this.state, event);
    this.state = state;
    this.effects = [...effects];
    return this;
  }

  /** Presses keys by name, separated by spaces. */
  press(keys: string): this {
    for (const key of keys.split(" ")) this.send({ type: "key", key, text: key.length === 1 ? key : key === "space" ? " " : "" });
    return this;
  }

  type(text: string): this {
    for (const char of text) this.send({ type: "key", key: char === " " ? "space" : char, text: char });
    return this;
  }

  /** Puts the cursor on a row, as moving there would. */
  focus(key: string): this {
    const index = rowsOf(this.state).findIndex((row) => row.key === key);
    if (index === -1) throw new Error(`No row ${key} among ${rowsOf(this.state).map((row) => row.key).join(", ")}`);
    this.state = { ...this.state, lists: { ...this.state.lists, [this.state.view]: { key, index, top: 0 } } };
    return this;
  }

  screen({ depth = 0, unicode = true }: Partial<Pick<Screen, "depth" | "unicode">> = {}): string[] {
    return render(this.state, { ...this.state.size, depth, unicode });
  }

  get text(): string {
    return this.screen().join("\n");
  }
  get footer(): string {
    return this.screen().at(-1) ?? "";
  }
  get message(): string {
    return this.state.message?.text ?? "";
  }
  get focused(): string {
    return focusedRow(this.state)?.key ?? "";
  }
  get apps(): string[] {
    return planOf(this.state.profile).items.map((item) => item.name);
  }
  get effect(): Effect | undefined {
    return this.effects[0];
  }
}

const NOTHING: MachineState = { native: new Set(), flatpak: new Set(), snap: new Set(), script: new Set(), steps: new Set() };

/** What a look at a simulated Arch machine finds. */
function machineWith(app: App, state: Partial<MachineState> = {}, listing: { native?: string; foreign?: string } = {}): Found {
  const scan = buildScan({ distro: "arch", ...listing });
  return { machine: { ...NOTHING, ...state }, scan, steps: [], warnings: [], asked: askedAbout(wholePlan(app.state.profile, "arch", scan)) };
}

const everything = (distro: DistroId): Partial<ProfileInput> => ({
  distro,
  name: "A setup with everything in it and a name as long as names may be",
  stacks: STACKS.map((stack) => stack.id),
  apps: CATALOG.map((app) => ({ id: app.id })),
  custom: [
    { manager: "native", name: "a-package-with-a-name-that-is-much-longer-than-what-fits-in-a-column-of-any-list" },
    { manager: "flatpak", name: "io.github.somebody.WithAVeryLongApplicationName" },
    { manager: "pacman", name: "only-arch" },
  ],
  steps: [
    { type: "group", name: "docker" },
    { type: "service", name: "my-daemon" },
    { type: "shell", shell: "fish" },
    { type: "dotfiles", repo: "https://github.com/somebody/a-repository-with-a-rather-long-name-for-dotfiles" },
    { type: "command", name: "Zeig 日本語 and more", run: `echo ${"x".repeat(300)}` },
  ],
});

describe("moving around", () => {
  it("starts in the catalog, on the first app", () => {
    const app = new App();
    expect(app.state.view).toBe("catalog");
    expect(app.focused).toBe(`app:${rowsOf(app.state).flatMap((row) => (row.kind === "app" ? [row.app.id] : []))[0]}`);
  });

  it("goes through the views with Tab and numbers", () => {
    const app = new App({ machine: "arch" });
    const views = (keys: string) => keys.split(" ").map((key) => app.press(key).state.view);
    expect(views("tab tab tab shift+tab 1 2 3")).toEqual(["plan", "machine", "catalog", "machine", "catalog", "plan", "machine"]);
  });

  it("has no machine view on a system it does not support", () => {
    const app = new App({ apps: [{ id: "git" }] });
    expect(app.text).not.toContain("Machine");
    expect(app.press("tab tab").state.view).toBe("catalog");
    expect(app.press("3").state.view).toBe("catalog");
    expect(app.message).toContain("does not support this system");
    expect(app.press("1 a").message).toContain("does not support this system");
  });

  it.each([
    ["j", 1],
    ["down", 1],
    ["ctrl+n", 1],
    ["j j j k", 2],
    ["j j up", 1],
    ["j ctrl+p", 0],
    ["k", 0],
    ["G g", 0],
    ["end home", 0],
    ["pagedown pageup", 0],
    ["ctrl+f ctrl+b", 0],
    ["ctrl+d ctrl+u", 0],
  ])("moves with %s", (keys, expected) => {
    const app = new App();
    const apps = rowsOf(app.state).filter((row) => row.selectable).map((row) => row.key);
    expect(app.press(keys).focused).toBe(apps[expected]);
  });

  it("jumps to the last row and stays there", () => {
    const app = new App().press("G");
    const last = rowsOf(app.state).at(-1)?.key;
    expect(app.focused).toBe(last);
    expect(app.press("j pagedown ctrl+d").focused).toBe(last);
  });

  it("keeps the row under the cursor on screen, and its category above it", () => {
    const app = new App({ size: [80, 24] });
    for (const key of ["j", "ctrl+d", "pagedown", "k", "ctrl+u", "G", "pageup"]) {
      for (let times = 0; times < 8; times += 1) {
        app.press(key);
        const row = focusedRow(app.state);
        const name = row?.kind === "app" ? row.app.name : "";
        const list = app.screen().slice(3, 16);
        expect(list.some((line) => line.startsWith(">") && line.includes(name.slice(0, 20)))).toBe(true);
        expect(list[0]).toMatch(/^ [A-Z][A-Za-z ]+ ─/);
      }
    }
  });

  it("goes through categories with brackets and with their pane", () => {
    const app = new App();
    const category = () => {
      const row = focusedRow(app.state);
      return row?.kind === "app" ? row.app.category : null;
    };
    const first = category();
    const second = (app.press("]"), category());
    expect(second).not.toBe(first);
    expect((app.press("["), category())).toBe(first);
    expect((app.press("h j"), category())).toBe(second);
    expect(app.state.pane).toBe("categories");
    expect(app.press("space").state.pane).toBe("apps");
    expect(app.press("left").state.pane).toBe("categories");
    expect(app.press("right").state.pane).toBe("apps");
    expect(app.state.past).toEqual([]);
  });

  it("scrolls the details and starts at their top on another row", () => {
    const app = new App({ size: [60, 16] });
    expect(app.press("J").state.detailTop).toBeGreaterThan(0);
    expect(app.press("J J J J J J").text).not.toContain("more line");
    expect(app.press("K K K K K K K").state.detailTop).toBe(0);
    expect(app.press("J j").state.detailTop).toBe(0);
  });

  it.each([16, 18, 19, 20, 24])("gets every line of the details on screen with J, and with K, in %i rows", (rows) => {
    const app = new App({ size: [60, rows] }).focus("app:chrome");
    const lines = detailsOf(app.state, 58, true).map((line) => line.map(({ text }) => text).join("").trim());
    expect(lines.length).toBeGreaterThan(5);
    for (const key of ["J", "K"]) {
      let seen = app.text;
      for (let times = 0; times < lines.length; times += 1) seen += app.press(key).text;
      expect(lines.filter((line) => !seen.includes(line)), key).toEqual([]);
    }
  });
});

describe("building a setup", () => {
  it.each(["space", "x", "enter"])("adds and removes an app with %s", (key) => {
    const app = new App().focus("app:git");
    app.press(key);
    expect(app.apps).toEqual(["Git"]);
    expect(app.message).toBe("Added Git from the Arch repositories, u to undo");
    app.press(key);
    expect(app.apps).toEqual([]);
    expect(app.message).toBe("Removed Git, u to undo");
  });

  it("removes with - and never adds with it", () => {
    const app = new App().focus("app:git").press("-");
    expect(app.apps).toEqual([]);
    expect(app.press("space -").apps).toEqual([]);
  });

  it("undoes and redoes, and forgets what was undone after another edit", () => {
    const app = new App().focus("app:git").press("space").focus("app:vim").press("space u");
    expect(app.apps).toEqual(["Git"]);
    expect(app.message).toBe("Undone: added Vim from the Arch repositories. U brings it back");
    expect(app.press("U").apps).toEqual(["Git", "Vim"]);
    expect(app.press("u u").apps).toEqual([]);
    expect(app.press("u").message).toBe("Nothing to undo");
    expect(app.press("ctrl+r").apps).toEqual(["Git"]);
    app.focus("app:curl").press("space U");
    expect(app.message).toBe("Nothing to redo");
    expect(app.apps).toEqual(["Git", "curl"]);
  });

  it("knows that undoing everything leaves nothing to save", () => {
    const app = new App().focus("app:git").press("space");
    expect(app.text).toContain("unsaved");
    expect(app.press("u").text).not.toContain("unsaved");
  });

  it("keeps an app out of a stack instead of losing the stack", () => {
    const app = new App({ stacks: ["base"] }).focus("app:git").press("space");
    expect(app.apps).not.toContain("Git");
    expect(app.state.profile).toMatchObject({ stacks: ["base"], exclude: ["git"] });
    expect(app.message).toContain("Left Git out of Base");
  });

  it("chooses a source and goes back to the automatic one", () => {
    const app = new App().focus("app:firefox").press("s");
    expect(app.text).toContain("Where Firefox comes from");
    expect(app.text).toContain("org.mozilla.firefox");
    app.press("j j enter");
    expect(app.state.profile.apps).toEqual([{ id: "firefox", source: "flatpak" }]);
    expect(app.message).toContain("Flathub");
    // The menu opens on what is chosen, so Home is the way back to automatic.
    app.press("s g enter");
    expect(app.state.profile.apps).toEqual([{ id: "firefox" }]);
    expect(app.message).toBe("Firefox is automatic again, from the Arch repositories, u to undo");
    expect(app.press("s escape").state.dialog).toBeNull();
  });

  it("names a script by the site it comes from", () => {
    const app = new App({ distro: "debian", size: [80, 30] }).focus("app:nvm").press("space");
    expect(app.message).toBe("Added nvm from the official script, u to undo");
    expect(app.text).toMatch(/nvm +script +raw\.githubusercontent\.com *\n/);
    expect(app.text).toMatch(/Official script +raw\.githubusercontent\.com *\n/);
  });

  it("shows only the setup with i, and keeps what is switched off in reach", () => {
    const app = new App();
    expect(app.press("i").message).toBe("Nothing in this setup yet");
    app.focus("app:git").press("space").focus("app:vim").press("space i");
    const keys = () => rowsOf(app.state).filter((row) => row.selectable).map((row) => row.key);
    expect(keys()).toEqual(["app:git", "app:vim"]);
    app.press("g space");
    expect(app.apps).toEqual(["Vim"]);
    expect(keys()).toEqual(["app:git", "app:vim"]);
    app.press("escape");
    expect(keys().length).toBe(CATALOG.length);
  });
});

describe("search", () => {
  it("finds while typing, and Escape clears it", () => {
    const app = new App().press("/").type("fire");
    expect(app.focused).toBe("app:firefox");
    expect(app.text).toContain("/ fire_");
    app.press("enter");
    expect(app.state.search).toBeNull();
    expect(app.press("space").apps).toEqual(["Firefox"]);
    app.press("escape");
    expect(app.state.query).toBe("");
    expect(app.focused).toBe("app:firefox");
  });

  it("starts on the app people mean, so Enter and Space add that one", () => {
    expect(new App().press("/").type("vs code").press("enter space").apps).toEqual(["Visual Studio Code"]);
  });

  it("types letters that are keys elsewhere, and moves with the arrows", () => {
    const app = new App().press("/").type("quit");
    expect(app.state.query).toBe("quit");
    app.press("ctrl+u").type("g").press("down");
    expect(app.focused).toBe(rowsOf(app.state).filter((row) => row.selectable)[1]?.key);
    expect(app.press("ctrl+u backspace").state.search).toBeNull();
  });

  it("searches from every view", () => {
    expect(new App().press("2 /").type("git").state).toMatchObject({ view: "catalog", query: "git" });
  });

  it("offers what it does not know as a package", () => {
    const app = new App().press("/").type("my-tool").press("enter");
    app.focus("offer").press("space");
    expect(app.text).toContain("Add my-tool");
    app.press("enter");
    expect(app.state.profile.custom).toEqual([{ manager: "pacman", name: "my-tool" }]);
    expect(app.state.query).toBe("");
    expect(app.focus("custom:pacman:my-tool").press("space").state.profile.custom).toEqual([]);
  });

  it("does not offer what the catalog has under that name", () => {
    const app = new App().press("/").type("firefox");
    expect(rowsOf(app.state).some((row) => row.kind === "offer")).toBe(false);
  });

  it("takes a paste as text, and never as keys", () => {
    const app = new App().send({ type: "paste", text: "q\n" });
    expect(app.effects).toEqual([]);
    expect(app.message).toContain("Press / to search");
    expect(app.press("/").send({ type: "paste", text: " firefox\n" }).state.query).toBe("firefox");
  });
});

describe("stacks, distros and sources", () => {
  it("switches stacks on and off while the menu stays open", () => {
    const app = new App().press("p space j space");
    const [first, second] = STACKS;
    expect(app.state.profile.stacks).toEqual([first?.id, second?.id]);
    expect(app.state.dialog?.kind).toBe("stacks");
    expect(app.message).toMatch(/^Added the .+ stack: \d+ new(, \d+ you already had)?, u to undo$/);
    expect(app.press("u").state.profile.stacks).toEqual([first?.id]);
    expect(app.press("U k space").state.profile.stacks).toEqual([second?.id]);
    expect(app.press("p").state.dialog).toBeNull();
  });

  it("tells what a stack adds before adding it", () => {
    const app = new App({ stacks: ["base"], apps: [{ id: "fzf" }], size: [120, 40] }).press("p");
    const { added, shared } = previewStack(app.state.profile, "terminal");
    expect(shared.length).toBeGreaterThan(0);
    expect(app.text).toMatch(new RegExp(`Terminal .*\\+${added.length} new, ${shared.length} shared`));
    expect(app.text).toMatch(/■ Base .*\d+ apps/);
  });

  it("moves the setup to another distro and says what it loses", () => {
    const app = new App({ stacks: ["base", "gaming"], size: [100, 30] }).press("d");
    expect(app.text).toMatch(/RHEL.* \d+ of \d+/);
    const before = app.state.profile;
    const place = DISTRO_IDS.indexOf("rhel") - DISTRO_IDS.indexOf("arch");
    app.press([...Array.from({ length: Math.abs(place) }, () => (place > 0 ? "j" : "k")), "enter"].join(" "));
    expect(app.state.profile).toMatchObject({ distro: "rhel", stacks: before.stacks });
    expect(app.message).toMatch(/^Now for /);
    expect(app.press("u").state.profile).toBe(before);
  });

  it("orders sources, turns them off, and keeps at least one", () => {
    const app = new App({ preferences: { sources: ["native", "flatpak", "aur"], aurHelper: "auto" } }).press("o");
    app.press("J");
    expect(app.state.profile.preferences.sources).toEqual(["flatpak", "native", "aur"]);
    expect(app.message).toBe("Flathub comes first now, u to undo");
    app.press("J");
    expect(app.state.profile.preferences.sources).toEqual(["flatpak", "aur", "native"]);
    expect(app.message).toMatch(/^Moved .+ down, u to undo$/);
    expect(app.press("space").state.profile.preferences.sources).toEqual(["flatpak", "aur"]);
    app.press("g space space space space space space");
    expect(app.state.profile.preferences.sources.length).toBeGreaterThan(0);
    expect(app.press("G space").state.profile.preferences.aurHelper).not.toBe("auto");
    expect(app.press("o").state.dialog).toBeNull();
  });

  it("switches the same source off and on again with the same key", () => {
    const app = new App({ preferences: { sources: ["native", "vendor", "flatpak"], aurHelper: "auto" } }).press("o space");
    expect(app.message).toBe("Turned off Arch repositories, u to undo");
    expect(app.state.profile.preferences.sources).toEqual(["vendor", "flatpak"]);
    app.press("space");
    expect(app.message).toBe("Turned on Arch repositories, as the last choice, u to undo");
    expect(app.state.profile.preferences.sources).toEqual(["vendor", "flatpak", "native"]);
    expect(app.press("space").state.profile.preferences.sources).toEqual(["vendor", "flatpak"]);
  });
});

describe("the plan", () => {
  it("shows the commands of the task under the cursor, and all of them with c", () => {
    const app = new App({ apps: [{ id: "git" }], size: [140, 40] }).press("2 G");
    const row = focusedRow(app.state);
    const commands = (row?.kind === "task" ? row.task.actions : []).flatMap((action) => (action.type === "run" ? [action.command] : []));
    expect(commands.length).toBeGreaterThan(0);
    const flat = (text: string) => text.replace(/\s*\\?\n[^\S\n]*(?:│[^\S\n]*)?/g, " ");
    for (const command of commands) expect(flat(app.text)).toContain(command.slice(0, 40));
    app.press("c");
    expect(app.text).toContain("Every command, in order");
    expect(app.press("escape").state.dialog).toBeNull();
  });

  it("offers every command of the setup in the page of commands", () => {
    const app = new App({ ...everything("fedora"), size: [120, 40] }).press("2 c g");
    let seen = "";
    for (let page = 0; page < 200; page += 1) {
      seen += `${app.screen().slice(5, -2).join("\n")}\n`;
      const top = app.state.dialog && "top" in app.state.dialog ? app.state.dialog.top : 0;
      app.press("pagedown");
      if (app.state.dialog && "top" in app.state.dialog && app.state.dialog.top === top) break;
    }
    const titles = planOf(app.state.profile).stages.flatMap((stage) => stage.tasks.map((task) => task.title));
    expect(titles.filter((title) => !seen.includes(title.slice(0, 40)))).toEqual([]);
  });

  it("adds, edits and removes a step of every type", () => {
    const app = new App().press("2 + enter").type("docker").press("enter");
    expect(app.state.profile.steps).toEqual([{ type: "group", name: "docker" }]);
    expect(app.message).toMatch(/^Added a step: .*docker/);

    app.press("+ j enter").type("syncthing").press("tab space enter");
    app.press("+ j j enter right enter");
    app.press("+ j j j enter").type("https://github.com/me/dots").press("enter");
    app.press("+ j j j j enter").type("echo hi").press("tab").type("Say hi").press("enter");
    expect(app.state.profile.steps.map((step) => step.type)).toEqual(["group", "service", "shell", "dotfiles", "command"]);
    expect(app.state.profile.steps[1]).toEqual({ type: "service", name: "syncthing", user: true });
    expect(app.state.profile.steps[4]).toEqual({ type: "command", run: "echo hi", name: "Say hi" });

    const task = rowsOf(app.state).find((row) => row.kind === "task" && row.task.title.includes("Say hi"));
    app.focus(task?.key ?? "").press("enter tab").type(" there").press("enter");
    expect(app.state.profile.steps[4]).toMatchObject({ run: "echo hi", name: "Say hi there" });
    expect(app.message).toMatch(/^Changed the step/);

    app.press("-");
    expect(app.state.profile.steps.map((step) => step.type)).toEqual(["group", "service", "shell", "dotfiles"]);
  });

  it("keeps a wrong value in the form, next to what is wrong", () => {
    const app = new App().press("2 + enter").type("not a group!").press("enter");
    expect(app.state.dialog?.kind).toBe("form");
    expect(app.text).toContain("✗");
    expect(app.state.profile.steps).toEqual([]);
    app.press("ctrl+u").type("video").press("enter");
    expect(app.state.profile.steps).toEqual([{ type: "group", name: "video" }]);
  });

  describe("a pasted command", () => {
    const paste = (text: string, keys = "") => new App().press(`2 + j j j j enter${keys}`).send({ type: "paste", text });

    it.each(["mkdir -p ~/fonts\r", "mkdir \\\r  -p \\\r  ~/fonts", "mkdir \\\n  -p ~/fonts\n", "mkdir \\\r\n  -p ~/fonts"])("is one line: %j", (text) => {
      expect(paste(text).press("enter").state.profile.steps).toEqual([{ type: "command", run: "mkdir -p ~/fonts" }]);
    });

    it.each(["rm -rf ~/.cache/fonts\rmkdir -p ~/fonts", "# install fonts\nmkdir -p ~/fonts"])("is not made out of several: %j", (text) => {
      for (const keys of ["", " x tab tab"]) {
        const app = paste(text, keys);
        const before = app.state.dialog;
        expect(app.text).toContain("One command per step");
        expect(app.text).not.toContain("mkdir");
        expect(app.type("ls").text).not.toContain("One command per step");
        expect(before).not.toEqual(app.state.dialog);
        expect(app.state.profile.steps).toEqual([]);
      }
    });

    it("may have line breaks where they mean nothing", () => {
      const app = new App().press("2 + j j j enter").send({ type: "paste", text: "https://github.com/me/dots\r" }).press("enter");
      expect(app.state.profile.steps).toMatchObject([{ repo: "https://github.com/me/dots" }]);
    });
  });

  it("fixes what is worth a look with f, and hides it with -", () => {
    const setup: Partial<ProfileInput> = { apps: [{ id: "zsh" }] };
    const app = new App(setup).press("2 g");
    const row = focusedRow(app.state);
    if (row?.kind !== "insight") throw new Error("Zsh without a login shell should be worth a look");
    app.press("f");
    if (app.state.dialog?.kind === "fixes") app.press("enter");
    expect(app.state.profile).not.toEqual(createProfile({ distro: "arch", ...setup }));
    expect(app.message).toMatch(/^Fixed: /);
    app.press("u g -");
    expect(rowsOf(app.state).some((other) => other.key === row.key)).toBe(false);
    expect(app.state.past).toEqual([]);
  });

  it("lists what the distro does not have, with a reason and the way to another source", () => {
    const missing = CATALOG.find((entry) => planOf(createProfile({ distro: "rhel", apps: [{ id: entry.id }] })).counts.unavailable > 0);
    const app = new App({ distro: "rhel", apps: [{ id: missing?.id ?? "" }] }).press("2");
    app.focus(rowsOf(app.state).find((row) => row.kind === "missing-item")?.key ?? "");
    expect(app.text).toContain(missing?.name);
    expect(app.press("enter").state.dialog).toMatchObject({ kind: "source", app: missing?.id });
    expect(app.press("escape -").apps).toEqual([]);
  });
});

describe("this machine", () => {
  it("looks at once, and sorts the setup by what it finds", () => {
    const app = new App({ machine: "arch", apps: [{ id: "git" }, { id: "vim" }, { id: "firefox" }] });
    expect(app.effect).toMatchObject({ type: "look", distro: "arch", known: null });
    expect(app.press("3").text).toContain("Looking at what is installed");
    app.send({ type: "found", found: machineWith(app, { native: new Set(["git"]), flatpak: new Set(["org.mozilla.firefox"]) }) });
    expect(app.effects).toEqual([]);
    const groups = rowsOf(app.state).flatMap((row) => (row.kind === "heading" ? [row.title] : row.kind === "diff" ? [row.entry.item.name] : []));
    expect(groups).toEqual(["To install", "Vim", "Installed in another way", "Firefox", "Already there", "Git"]);
  });

  it("names the package that stands in for the one of the setup", () => {
    const app = new App({ machine: "arch", apps: [{ id: "vim" }, { id: "firefox" }] });
    app.send({ type: "found", found: machineWith(app, { native: new Set(["gvim"]), flatpak: new Set(["org.mozilla.firefox"]) }) }).press("3");
    expect(app.text).toMatch(/Vim +pacman +as gvim/);
    expect(app.text).toMatch(/Firefox +flathub +setup wants pa/);
  });

  it("adds what is installed and not in the setup, one by one or all at once", () => {
    const app = new App({ machine: "arch" });
    app.send({ type: "found", found: machineWith(app, { native: new Set(["git", "vim"]) }, { native: "git\nvim\nmy-own-thing\n" }) }).press("3");
    const found = () => rowsOf(app.state).filter((row) => row.kind.startsWith("found-")).map((row) => row.key);
    expect(found().length).toBe(3);
    expect(app.press("g").focused).toBe(found()[0]);
    const next = found()[1];
    app.press("space");
    expect(app.state.profile.apps.length).toBe(1);
    // What was added moves to another group, and the cursor goes on to the next one.
    expect(app.focused).toBe(next);
    app.press("u A");
    expect(app.apps).toEqual(["Git", "Vim"]);
    app.focus(rowsOf(app.state).find((row) => row.kind === "found-package")?.key ?? "").press("A");
    expect(app.state.profile.custom.map((custom) => custom.name)).toEqual(["my-own-thing"]);
  });

  it("asks again only for things it never asked about", () => {
    const app = new App({ machine: "arch" });
    app.send({ type: "found", found: machineWith(app) });
    expect(app.focus("app:git").press("space").effects).toEqual([]);
    app.press("/").type("never-heard-of-it").press("enter").focus("offer").press("space enter");
    expect(app.effect?.type).toBe("look");
    expect(app.send({ type: "found", found: machineWith(app) }).effects).toEqual([]);
    expect(app.press("3 r").effect).toMatchObject({ type: "look", known: null });
    expect(app.press("r").effects).toEqual([]);
  });

  it("says why it could not look, and how to try again", () => {
    const app = new App({ machine: "arch" }).send({ type: "not-found", error: "pacman did not answer" }).press("3");
    expect(app.text).toContain("pacman did not answer");
    expect(app.press("r").effect?.type).toBe("look");
  });

  it("compares and applies a setup for another distro once it is moved to this one", () => {
    const app = new App({ distro: "fedora", apps: [{ id: "git" }], machine: "arch" });
    expect(app.effect).toMatchObject({ type: "look", distro: "arch" });
    app.press("3").send({ type: "found", found: machineWith(app, { native: new Set(["git"]) }) });
    expect(app.text).toContain("This setup is for Fedora");
    expect(app.press("a").effects).toEqual([]);
    expect(app.message).toBe("This setup is for Fedora. To use it here, press d and choose Arch");
    expect(app.footer).not.toContain("apply");
    app.press("d");
    const place = DISTRO_IDS.indexOf("arch") - DISTRO_IDS.indexOf("fedora");
    app.press(Array.from({ length: Math.abs(place) }, () => (place > 0 ? "j" : "k")).join(" "));
    expect(app.text).toContain("This machine.");
    expect(app.press("enter").text).toContain("Already there");
    expect(app.press("a").text).toContain("Apply to this machine");
  });

  it.each(DISTRO_IDS)("says how to use a setup for %s here, in 80 columns", (distro) => {
    for (const machine of [null, ...DISTRO_IDS.filter((id) => id !== distro)]) {
      const app = new App({ distro, machine, size: [80, 24] }).press("a");
      expect(app.text).toContain(app.message);
    }
  });
});

describe("applying", () => {
  const ready = () => {
    const app = new App({ machine: "arch", apps: [{ id: "git" }, { id: "vim" }] });
    return app.send({ type: "found", found: machineWith(app, { native: new Set(["git"]) }) });
  };

  it("asks first, with the dry run as the first choice", () => {
    const app = ready().press("a");
    expect(app.effects).toEqual([]);
    expect(app.text).toContain("1 app to install, 1 app already there");
    expect(app.press("escape").effects).toEqual([]);
    expect(app.press("a enter").effect).toMatchObject({ type: "apply", dryRun: true, plan: createPlan(app.state.profile) });
    expect(ready().press("a j enter").effect).toMatchObject({ type: "apply", dryRun: false });
  });

  it("counts apps and packages apart", () => {
    const app = new App({ machine: "arch", apps: [{ id: "git" }, { id: "vim" }], custom: [{ manager: "native", name: "cowsay" }, { manager: "native", name: "sl" }] });
    app.send({ type: "found", found: machineWith(app, { native: new Set(["cowsay", "sl"]) }) });
    expect(app.press("a").text).toContain("2 apps to install, 2 packages already there");
  });

  it("comes back to the machine and looks at it again", () => {
    const app = ready().press("a enter");
    app.send({ type: "applied", dryRun: true, run: { exitCode: 0, results: [] } });
    expect(app.state.view).toBe("machine");
    expect(app.effect).toMatchObject({ type: "look", known: null });
    expect(app.message).toBe("Dry run finished. Nothing was changed");
  });

  it.each([
    [{ exitCode: 0, results: [{ status: "installed", source: "native", package: "vim" }, { status: "present", source: "native", package: "git" }] }, "Done: 1 installed, 1 already there"],
    [{ exitCode: 1, results: [{ status: "failed", source: "native", package: "vim" }] }, "1 item failed, 0 installed. Apply again to retry only those"],
    [{ exitCode: 3, results: [] }, "The script stopped early, with exit code 3"],
    [{ exitCode: 130, results: [] }, "Cancelled. The machine is as it was, or as far as the script got"],
  ])("sums up how it went", (run, text) => {
    expect(ready().send({ type: "applied", dryRun: false, run }).message).toBe(text);
  });

  it("has nothing to apply in an empty setup", () => {
    expect(new App({ machine: "arch" }).press("a").message).toContain("nothing to apply");
  });
});

describe("files", () => {
  it("saves under the name it was opened with, without asking", () => {
    const app = new App({ path: "mine.json" }).focus("app:git").press("space w");
    expect(app.text).toContain("mine.json");
    app.press("enter");
    const { effect } = app;
    if (effect?.type !== "write") throw new Error("Nothing to write");
    expect(effect).toMatchObject({ replace: false, files: [{ path: "mine.json" }] });
    expect(JSON.parse(effect.files[0]?.content ?? "")).toMatchObject({ apps: [{ id: "git" }] });
    app.send({ type: "written", request: effect.request });
    expect(app.message).toBe(`Saved mine.json. Restore it with: ${PROGRAM} apply mine.json`);
    expect(app.text).not.toContain("unsaved");
  });

  it("asks before it replaces another file", () => {
    const app = new App().focus("app:git").press("space w ctrl+u").type("other.json").press("enter");
    const { effect } = app;
    if (effect?.type !== "write") throw new Error("Nothing to write");
    expect(effect.replace).toBe(false);
    app.send({ type: "exists", request: effect.request, existing: ["other.json"] });
    expect(app.text).toContain("other.json already exists");
    expect(app.press("j enter").effect).toMatchObject({ type: "write", replace: true });
    app.send({ type: "exists", request: effect.request, existing: ["other.json"] }).press("enter");
    expect(app.state.dialog).toMatchObject({ kind: "path", input: { value: "other.json" } });
  });

  it("says when its own file changed on disk, and saves only when told to", () => {
    const app = new App({ path: "mine.json" }).focus("app:git").press("space q enter");
    const { effect } = app;
    if (effect?.type !== "write") throw new Error("Nothing to write");
    app.send({ type: "exists", request: effect.request, existing: ["mine.json"] });
    expect(app.text).toContain("mine.json changed on disk since you opened it");
    app.press("j enter");
    expect(app.effect).toMatchObject({ type: "write", replace: true });
    expect(app.send({ type: "written", request: effect.request }).effect).toEqual({ type: "exit", code: 0 });
  });

  it("keeps the name in the field when writing fails", () => {
    const app = new App().press("w enter");
    const { effect } = app;
    if (effect?.type !== "write") throw new Error("Nothing to write");
    app.send({ type: "not-written", request: effect.request, error: "Permission denied" });
    expect(app.text).toContain("Permission denied");
    expect(app.press("ctrl+u enter").text).toContain("Enter a name");
  });

  it.each([
    ["enter", ["setup.json"]],
    ["j enter", ["bootstack-arch.sh"]],
    ["j j enter", ["README.md"]],
    ["j j j enter", ["my-setup/README.md", "my-setup/setup.json", "my-setup/bootstack-arch.sh"]],
  ])("exports with e %s", (keys, paths) => {
    const app = new App({ apps: [{ id: "git" }] }).press(`e ${keys} enter`);
    const { effect } = app;
    expect(effect?.type === "write" ? effect.files.map((file) => file.path).sort() : []).toEqual([...paths].sort());
  });

  it("copies a link that opens the same setup, and shows it", () => {
    const app = new App({ apps: [{ id: "git" }], steps: [{ type: "command", run: "echo secret" }] }).press("y");
    const { effect } = app;
    const link = effect?.type === "copy" ? effect.text : "";
    expect(link).toContain(WEB_URL);
    const opened = readLink(link, "arch");
    expect(opened?.ok && opened.profile.apps).toEqual([{ id: "git" }]);
    expect(app.text).toContain("Left out a command: links may not run code.");
    expect(app.press("escape").state.dialog).toBeNull();
  });

  it("shows a link that opens as it is on screen, and says so when it takes several lines", () => {
    const setup: Partial<ProfileInput> = { stacks: ["base", "gaming"], custom: [{ manager: "aur", name: "some-package-of-mine" }] };
    const app = new App({ ...setup, path: "mine.json", size: [80, 24] }).press("y");
    const lines = app.screen();
    const first = lines.findIndex((line) => line.includes(WEB_URL));
    const last = lines.findIndex((line, index) => index > first && line.trim() === "");
    expect(last - first).toBeGreaterThan(1);
    const opened = readLink(lines.slice(first, last).join("\n"), "arch");
    expect(opened?.ok && opened.profile).toEqual(app.state.profile);
    expect(app.text).toContain("several lines");
    expect(app.text.replace(/\s/g, "")).toContain(`${PROGRAM} share mine.json`.replace(/\s/g, ""));
    expect(new App({ ...setup, size: [300, 24] }).press("y").text).not.toContain("several lines");
  });

  it("renames, and does not accept an empty name", () => {
    const app = new App().press("n ctrl+u").type("Laptop").press("enter");
    expect(app.state.profile.name).toBe("Laptop");
    expect(app.message).toBe("Renamed to Laptop, u to undo");
    app.press("n ctrl+u enter");
    expect(app.state.dialog).toMatchObject({ kind: "name" });
    expect(app.state.profile.name).toBe("Laptop");
  });
});

describe("leaving", () => {
  const changed = () => new App().focus("app:git").press("space");

  it.each(["q", "ctrl+c"])("leaves at once with %s when there is nothing to save", (key) => {
    expect(new App().press(key).effect).toEqual({ type: "exit", code: 0 });
  });

  it("asks about unsaved changes", () => {
    const app = changed().press("q");
    expect(app.effects).toEqual([]);
    expect(app.text).toContain("Quit with unsaved changes?");
    expect(app.press("escape").state.dialog).toBeNull();
    expect(app.press("q j enter").effect).toEqual({ type: "exit", code: 0 });
  });

  it("saves and leaves, but only once the file is written", () => {
    const app = changed().press("q enter");
    expect(app.state.dialog?.kind).toBe("path");
    app.press("enter");
    const { effect } = app;
    if (effect?.type !== "write") throw new Error("Nothing to write");
    expect(app.send({ type: "written", request: effect.request }).effect).toEqual({ type: "exit", code: 0 });

    for (const keys of ["escape", "ctrl+c escape", "ctrl+c j j enter"]) {
      const stays = changed().press(`q enter ${keys} w enter`);
      expect(stays.send({ type: "written", request: effect.request }).effects, keys).toEqual([]);
    }
  });

  it("always leaves when Ctrl+C is pressed twice", () => {
    expect(changed().press("ctrl+c ctrl+c").effect).toEqual({ type: "exit", code: 130 });
    expect(changed().press("2 + enter ctrl+c ctrl+c").effect).toEqual({ type: "exit", code: 130 });
    expect(changed().press("/ ctrl+c ctrl+c").effect).toEqual({ type: "exit", code: 130 });
  });

  it("goes to the shell with Ctrl+Z and draws again with Ctrl+L, also from a menu", () => {
    expect(new App().press("ctrl+z").effect).toEqual({ type: "suspend" });
    expect(new App().press("p ctrl+z").effect).toEqual({ type: "suspend" });
    expect(new App().press("ctrl+l").effect).toEqual({ type: "redraw" });
  });
});

describe("what came up while opening", () => {
  const LEFT_OUT = "steps: Left out a command: downloads may not run code. To keep everything, save the file and read it first";

  it("is there at once, and stays in the plan until it is hidden", () => {
    const app = new App({ apps: [{ id: "git" }], notices: [LEFT_OUT], size: [80, 24] });
    expect(app.text).toContain("Left out a command: downloads may not run code");
    app.press("2");
    expect(app.message).toBe("");
    expect(rowsOf(app.state).slice(0, 2)).toMatchObject([{ kind: "heading", title: "Worth a look" }, { kind: "notice", text: LEFT_OUT }]);
    app.press("g");
    // The line in the list is cut, so the details have the rest.
    expect(app.text.replace(/\s+/g, " ")).toContain(LEFT_OUT);
    expect(app.footer).toContain("- hide");
    app.press("-");
    expect(rowsOf(app.state).some((row) => row.kind === "notice")).toBe(false);
    expect(app.state.past).toEqual([]);
  });

  it("points to the plan when there is more than one", () => {
    const app = new App({ notices: [LEFT_OUT, "stacks: Unknown stack"], size: [80, 24] });
    expect(app.text).toContain("2 things to know about this setup. Press 2 to read them");
    expect(app.press("2").text).toContain("stacks: Unknown stack");
  });
});

describe("a window that is too small", () => {
  it("says so, and changes nothing that cannot be seen", () => {
    const app = new App().focus("app:git").press("space").send({ type: "resize", columns: 59, rows: 16 });
    expect(app.text).toContain("Make it at least 60 by 16");
    const before = app.state.profile;
    expect(app.press("space x j p space").state.profile).toBe(before);
    expect(app.state.dialog).toBeNull();
    expect(app.press("q").effects).toEqual([]);
    expect(app.text).toContain("ctrl+c quits anyway");
    expect(app.press("ctrl+c").effect).toEqual({ type: "exit", code: 130 });
    app.press("escape").send({ type: "resize", columns: 60, rows: 16 });
    expect(app.text).toContain("Catalog");
  });
});

describe("the screen", () => {
  const sizes = [1, 20, 59, 60, 61, 80, 99, 100, 101, 139, 140, 300].flatMap((columns) => [1, 15, 16, 17, 24, 29, 40, 70].map((rows) => [columns, rows] as const));
  const looks = ([0, 16, 256] as const).flatMap((depth) => [true, false].map((unicode) => ({ depth, unicode })));

  /** Everything that can be on screen, as keys from the start. */
  const places: Record<string, string> = {
    catalog: "1",
    "the end of the catalog": "1 G",
    categories: "1 h j",
    search: "1 / d o",
    "search without a match": "1 / z z z q q",
    "only the setup": "1 i",
    plan: "2",
    "the end of the plan": "2 G",
    machine: "3",
    "the end of the machine": "3 G",
    stacks: "p j",
    distro: "d",
    order: "o",
    source: "1 g s",
    "step types": "2 +",
    "a form": "2 + j j j enter x tab tab",
    "a form with errors": "2 + j j j j enter enter",
    export: "e",
    apply: "a",
    quit: "1 g space q",
    name: "n",
    path: "w",
    help: "?",
    commands: "2 c",
    link: "y",
  };

  const check = (app: App, where: string, { depth, unicode }: (typeof looks)[number]) => {
    const { columns, rows } = app.state.size;
    const lines = render(app.state, { columns, rows, depth, unicode, ...(depth === 256 ? { background: "dark" as const } : {}) });
    const at = `${where} at ${columns}x${rows}, ${depth} colors${unicode ? "" : ", ASCII"}`;
    expect(lines.length, at).toBe(rows);
    expect(lines.filter((line) => visibleWidth(line) > columns), at).toEqual([]);
    expect(lines.some((line) => /[\n\r\t]/.test(line)), at).toBe(false);
  };

  it.each(Object.entries(places))("fills any terminal exactly: %s", (where, keys) => {
    for (const setup of [{}, everything("arch")]) {
      const app = new App({ ...setup, machine: "arch", size: [120, 40] });
      app.send({ type: "found", found: machineWith(app, { native: new Set(["git", "vim"]), flatpak: new Set(["org.mozilla.firefox"]) }, { native: "git\nvim\nmy-own-thing\n", foreign: "some-aur-thing\n" }) });
      app.press(keys);
      sizes.forEach(([columns, rows], index) => {
        app.send({ type: "resize", columns, rows });
        // Neighboring sizes take turns, so every size and every look are covered without all pairs.
        for (const turn of [index, index + 3]) check(app, where, looks[turn % looks.length] ?? { depth: 0, unicode: true });
      });
    }
  });

  it("uses only ASCII without UTF-8, and no codes without colors", () => {
    for (const keys of Object.values(places)) {
      const app = new App({ ...everything("arch"), name: "Café 日本", machine: "arch" }).press(keys);
      expect(app.screen({ unicode: false })[0]).toContain("Cafe ????");
      for (const line of app.screen({ depth: 0, unicode: false })) expect(line).toMatch(/^[\x20-\x7e]*$/);
    }
  });

  it("always shows how to get help and how to leave", () => {
    for (const [columns] of sizes.filter(([width, height]) => width >= 60 && height === 24)) {
      for (const view of ["1", "2", "3"]) {
        const app = new App({ stacks: ["base"], machine: "arch", size: [columns, 24] }).press(view);
        expect(app.footer).toContain("? help  q quit");
      }
    }
  });

  it("answers a key well within a frame with the whole catalog in the setup", () => {
    const app = new App({ ...everything("arch"), machine: "arch", size: [140, 40] });
    app.send({ type: "found", found: machineWith(app, { native: new Set(["git"]) }) });
    const ROUNDS = 40;
    /** Milliseconds of work per key. Time on the clock depends on what else the machine is doing. */
    const cost = (before: string, keys: string[]) => {
      app.press(before).screen({ depth: 256 });
      const begin = process.cpuUsage();
      for (let index = 0; index < ROUNDS; index += 1) app.press(keys[index % keys.length] ?? "j").screen({ depth: 256 });
      const { user, system } = process.cpuUsage(begin);
      return (user + system) / 1000 / ROUNDS;
    };
    const costs = {
      move: cost("1", ["j", "ctrl+d", "k"]),
      toggle: cost("1 g", ["space"]),
      search: cost("1 /", ["f", "i", "r", "escape", "/"]),
      plan: cost("escape 2", ["j", "k"]),
      machine: cost("3", ["j", "k"]),
      stacks: cost("p", ["j", "k"]),
    };
    for (const [what, milliseconds] of Object.entries(costs)) expect(milliseconds, what).toBeLessThan(16);
  });
});

describe("what it looks like", () => {
  it("shows an empty setup and where to begin", () => {
    expect(new App({ size: [60, 16] }).press("2").screen().map((line) => line.trimEnd())).toMatchInlineSnapshot(`
      [
        " My setup                                0 apps  Arch Linux",
        " Nothing here yet. Press p for stacks, or 1 for the catalog",
        "─ 1 Catalog ─[2 Plan]───────────────────────────────────────",
        "   This setup is empty",
        "",
        "",
        "",
        "",
        "",
        "",
        "────────────────────────────────────────────────────────────",
        " p  start from a stack",
        " 1  choose apps in the catalog",
        " +  add a step, like dotfiles or a service",
        "────────────────────────────────────────────────────────────",
        " + step  / search  p stacks  d distro  ? help  q quit",
      ]
    `);
  });

  it("shows the plan of a small setup, with the commands of a task", () => {
    const app = new App({ name: "Laptop", apps: [{ id: "git" }], steps: [{ type: "group", name: "video" }], size: [72, 24] }).press("2 j j j");
    expect(app.screen().map((line) => line.trimEnd())).toMatchInlineSnapshot(`
      [
        " Laptop                                       1 app, 1 step  Arch Linux",
        " ■ 1 pacman  ■ 1 step",
        "─ 1 Catalog ─[2 Plan]───────────────────────────────────────────────────",
        " 1  Check this machine ────────────────────────────────────────────────",
        "   Distro, root access and network",
        " 2  Prepare the repositories ──────────────────────────────────────────",
        "   Refresh package lists and upgrade the system               1 command",
        " 3  Install Arch packages ■ ──────────────────────────────────── 1 app",
        "   Install in one transaction                                 1 command",
        " 4  Finish the setup ────────────────────────────────────────── 1 step",
        ">■ Add you to the video group                                 1 command",
        "",
        "",
        "",
        "",
        "",
        "────────────────────────────────────────────────────────────────────────",
        " Add you to the video group",
        " $ sudo usermod -aG video $USER",
        "",
        "",
        "",
        "────────────────────────────────────────────────────────────────────────",
        " enter edit  c all commands  + step  - remove  ? help  q quit",
      ]
    `);
  });

  it("shows the menu of sources over the catalog", () => {
    const app = new App({ apps: [{ id: "firefox", source: "flatpak" }], size: [72, 20] }).focus("app:firefox").press("s");
    const lines = app.screen();
    const top = lines.findIndex((line) => line.includes("┌"));
    const left = lines[top]?.indexOf("┌") ?? 0;
    const box = lines.slice(top, lines.findIndex((line) => line.includes("└")) + 1).map((line) => line.slice(left, (lines[top]?.indexOf("┐") ?? 0) + 1));
    expect(box).toMatchInlineSnapshot(`
      [
        "┌─ Where Firefox comes from ───────────────────┐",
        "│  □ Automatic           Arch repositories     │",
        "│  □ Arch repositories   firefox               │",
        "│ >■ Flathub             org.mozilla.firefox   │",
        "│  □ Snap Store          firefox               │",
        "│                                              │",
        "│ No known drawbacks                           │",
        "└──────────────────────────────────────────────┘",
      ]
    `);
  });
});

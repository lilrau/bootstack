import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { DISTRO_IDS } from "@bootstack/core";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import process from "node:process";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { visibleWidth } from "../src/output";
import { CLI, findCommand, Lab } from "./lab";

/**
 * The published bundle in a real pseudo-terminal, which `script` from util-linux
 * provides. The package managers are the simulated ones of the lab.
 */
const SCRIPT = findCommand("script");
const COLUMNS = 100;
const ROWS = 30;
const ENTER_SCREEN = "\u001b[?1049h";
const LEAVE_SCREEN = "\u001b[?1049l";
const SHOW_CURSOR = "\u001b[?25h";

/** Enough of a terminal to know what is on the screen: the app only moves, writes and erases. */
function screenOf(output: string): string[] {
  const rows = Array.from({ length: ROWS }, () => "");
  let row = 0;
  let column = 0;
  const pattern = /\u001b\[([0-9;?]*)([A-Za-z])|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\r|\n|[^\u001b\r\n]+/g;
  for (const [text, parameters = "", final] of output.matchAll(pattern)) {
    if (final === "H") {
      const [line = 1, place = 1] = parameters.split(";").map(Number);
      row = (line || 1) - 1;
      column = (place || 1) - 1;
    } else if (final === "J") rows.fill("");
    else if (final === "K") rows[row] = (rows[row] ?? "").slice(0, column);
    else if (text === "\r") column = 0;
    else if (text === "\n") row = Math.min(ROWS - 1, row + 1);
    else if (final === undefined && !text.startsWith("\u001b")) {
      const line = (rows[row] ?? "").padEnd(column);
      rows[row] = line.slice(0, column) + text + line.slice(column + text.length);
      column += text.length;
    }
  }
  return rows;
}

class Session {
  output = "";
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly closed: Promise<number | null>;

  /** `line` runs in a shell of its own, with the terminal already at its size. */
  constructor(lab: Lab, line: string, env: Record<string, string> = {}) {
    this.child = spawn(SCRIPT ?? "script", ["-qefc", `stty cols ${COLUMNS} rows ${ROWS}; ${line}`, "/dev/null"], {
      cwd: lab.path("work"),
      env: {
        PATH: `${lab.path("guard")}:${lab.path("arch", "bin")}:${lab.path("tools")}`,
        HOME: lab.path("arch", "home"),
        TMPDIR: lab.directory,
        BOOTSTACK_ROOT: lab.path("arch", "root"),
        STATE: lab.path("arch"),
        SHELL: "/bin/sh",
        LANG: "C.UTF-8",
        TERM: "xterm-256color",
        ...env,
      },
    });
    this.child.stdout.setEncoding("utf8").on("data", (chunk: string) => (this.output += chunk));
    this.child.stdin.on("error", () => undefined);
    this.closed = new Promise((resolve) => this.child.on("close", resolve));
  }

  get screen(): string {
    return screenOf(this.output.slice(this.output.lastIndexOf(ENTER_SCREEN))).join("\n");
  }

  async until(what: string, ready: () => boolean): Promise<void> {
    const deadline = Date.now() + 30_000;
    while (!ready()) {
      if (Date.now() > deadline) throw new Error(`Waited for ${what}, but the screen shows:\n${this.screen}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  shows = (text: string) => this.until(`"${text}"`, () => this.screen.includes(text));

  send(keys: string): this {
    this.child.stdin.write(keys);
    return this;
  }

  exit = () => this.closed;
  kill = () => this.child.kill("SIGKILL");
}

const lab = new Lab();
const sessions: Session[] = [];
const NODE = `'${process.execPath}' '${CLI}'`;

function open(line = `exec ${NODE} ui`, env: Record<string, string> = {}): Session {
  const session = new Session(lab, line, env);
  sessions.push(session);
  return session;
}

/** Process of an app whose shell wrote it down. */
const pid = (): number => Number(readFileSync(lab.path("work", "pid"), "utf8"));

/** Changes the size of the window of that app, as its terminal would. */
async function resize(columns: number, rows: number): Promise<void> {
  const stty = spawn(findCommand("stty") ?? "stty", ["-F", readlinkSync(`/proc/${pid()}/fd/0`), "cols", String(columns), "rows", String(rows)]);
  await new Promise((resolve) => stty.on("close", resolve));
}

/** Puts a command in front of the simulated ones, for one session. */
function withCommand(name: string, body: string): Record<string, string> {
  const folder = lab.path(`with-${name}`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/${name}`, `#!/bin/sh\n${body}\n`);
  chmodSync(`${folder}/${name}`, 0o755);
  return { PATH: [folder, lab.path("guard"), lab.path("arch", "bin"), lab.path("tools")].join(":") };
}

/** The normal screen is back, with a cursor, line breaks and plain pastes. */
function expectRestored(output: string) {
  const end = output.slice(output.lastIndexOf(ENTER_SCREEN) + ENTER_SCREEN.length);
  for (const code of [LEAVE_SCREEN, SHOW_CURSOR, "\u001b[?7h", "\u001b[?2004l"]) expect(end).toContain(code);
  const after = end.slice(end.lastIndexOf(LEAVE_SCREEN));
  expect(after).not.toMatch(/\u001b\[\?(?:1049|2004)h|\u001b\[\?25l/);
}

beforeAll(() => {
  mkdirSync(lab.path("work"));
  mkdirSync(lab.path("guard"));
  // Whatever a test presses by mistake, an install script never runs for real.
  writeFileSync(
    lab.path("guard", "sh"),
    `#!/bin/sh
case " $* " in *bootstack-*.sh*) case " $* " in *" --dry-run "*) ;; *) echo "Not a dry run"; exit 99 ;; esac ;; esac
exec /bin/sh "$@"
`,
  );
  chmodSync(lab.path("guard", "sh"), 0o755);
});
afterEach(() => sessions.splice(0).forEach((session) => session.kill()));
afterAll(() => lab.remove());

describe.skipIf(!SCRIPT)("in a real terminal", () => {
  it("composes two stacks, saves the file and gives the terminal back", async () => {
    const app = open();
    await app.shows("Press p to start from a stack");
    expect(app.screen.split("\n").map(visibleWidth).every((width) => width <= COLUMNS)).toBe(true);
    app.send("p");
    await app.shows("Combine as many as you like");
    app.send(" ");
    await app.shows("Added the Base stack");
    app.send("j ");
    await app.shows("Added the Terminal stack");
    app.send("\u001b");
    await app.until("the menu to close", () => !app.screen.includes("Combine as many"));
    app.send("w");
    await app.shows("Save the setup");
    app.send("\u0015mine.json\r");
    await app.shows("Saved mine.json");
    expect(JSON.parse(readFileSync(lab.path("work", "mine.json"), "utf8"))).toMatchObject({ distro: "arch", stacks: ["base", "terminal"] });
    app.send("q");
    expect(await app.exit()).toBe(0);
    expectRestored(app.output);
  });

  it("opens a file, and does not lose changes by accident", async () => {
    lab.write("work/opened.json", { version: 1, name: "Opened", distro: "arch", apps: [{ id: "git" }] });
    const app = open(`exec ${NODE} ui opened.json`);
    await app.shows("Opened");
    app.send("nX\r");
    await app.shows("OpenedX");
    app.send("q");
    await app.shows("Quit with unsaved changes?");
    app.send("\r");
    expect(await app.exit()).toBe(0);
    expect(readFileSync(lab.path("work", "opened.json"), "utf8")).toContain("OpenedX");
    expectRestored(app.output);
  });

  it("does not lose what somebody else saved in the meantime", async () => {
    const setup = { version: 1, name: "Shared", distro: "arch", apps: [{ id: "git" }] };
    const read = () => readFileSync(lab.path("work", "shared.json"), "utf8");
    lab.write("work/shared.json", setup);
    const app = open(`exec ${NODE} ui shared.json`);
    await app.shows("Shared");
    app.send("nX\r");
    await app.shows("SharedX");
    lab.write("work/shared.json", { ...setup, name: "From elsewhere" });
    app.send("w\r");
    await app.shows("shared.json changed on disk since you opened it");
    expect(read()).toContain("From elsewhere");
    app.send("j\r");
    await app.shows("Saved shared.json");
    expect(read()).toContain("SharedX");
    // From here on it is the file the app wrote.
    app.send("nY\r");
    await app.shows("SharedXY");
    app.send("w\r");
    await app.shows("Saved shared.json");
    expect(read()).toContain("SharedXY");
    app.send("q");
    expect(await app.exit()).toBe(0);
  });

  it("moves a setup from another distro to this machine, compares it and offers to apply it", async () => {
    lab.write("work/fedora.json", { version: 1, name: "From Fedora", distro: "fedora", apps: [{ id: "git" }] });
    const app = open(`exec ${NODE} ui fedora.json`);
    await app.shows("From Fedora");
    app.send("a");
    await app.shows("press d and choose Arch");
    app.send("3");
    await app.shows("This setup is for Fedora");
    app.send("d");
    await app.shows("Everything in the setup stays");
    const place = DISTRO_IDS.indexOf("arch") - DISTRO_IDS.indexOf("fedora");
    app.send((place > 0 ? "j" : "k").repeat(Math.abs(place)));
    await app.shows("This machine.");
    app.send("\r");
    await app.shows("To install");
    app.send("a");
    await app.shows("Apply to this machine");
    app.send("\u001b");
    await app.until("the menu to close", () => !app.screen.includes("Apply to this machine"));
    app.send("u");
    await app.shows("This setup is for Fedora");
    app.send("q");
    expect(await app.exit()).toBe(0);
  });

  it("says what came up while opening on the screen of the app", async () => {
    lab.write("work/unknown.json", { version: 1, name: "Unknown", distro: "arch", stacks: ["quantum"], apps: [{ id: "git" }] });
    const app = open(`exec ${NODE} ui unknown.json`);
    await app.shows("quantum");
    app.send("2");
    await app.shows("Worth a look");
    expect(app.screen).toContain("quantum");
    app.send("q");
    expect(await app.exit()).toBe(0);
  });

  it("says that it does not know this system, and what is left to do there", async () => {
    mkdirSync(lab.path("work", "gentoo", "etc"), { recursive: true });
    lab.write("work/gentoo/etc/os-release", 'ID=gentoo\nPRETTY_NAME="Gentoo Linux"\n');
    const app = open(`exec ${NODE} ui`, { BOOTSTACK_ROOT: lab.path("work", "gentoo") });
    await app.shows("Gentoo Linux is not supported, so this shows Ubuntu");
    expect(app.screen).not.toContain("3 Machine");
    app.send("a");
    await app.shows("does not support this system");
    app.send("q");
    expect(await app.exit()).toBe(0);
  });

  it("closes at once, also while it still looks at the machine", async () => {
    const app = open(`exec ${NODE} ui`, withCommand("pacman", 'sleep 5; echo done >>"$STATE/looked"'));
    await app.shows("Press p to start from a stack");
    app.send("q");
    expect(await app.exit()).toBe(0);
    expect(existsSync(lab.path("arch", "looked"))).toBe(false);
    expectRestored(app.output);
  });

  it("compares with the machine in the background", async () => {
    const app = open();
    await app.shows("Press p to start from a stack");
    app.send("3");
    await app.shows("On this machine, not in this setup");
    app.send("q");
    expect(await app.exit()).toBe(0);
  });

  it("does not take a machine for empty when its package manager gives no list", async () => {
    const app = open(`exec ${NODE} ui`, withCommand("pacman", "echo 'error: could not lock database' >&2; exit 1"));
    await app.shows("Press p to start from a stack");
    app.send("3");
    await app.shows("Could not look at this machine");
    expect(app.screen).toContain("Pacman: pacman failed (error: could not lock");
    app.send("q");
    expect(await app.exit()).toBe(0);
  });

  it("says when a package system did not say whether the setup is there", async () => {
    const app = open(`exec ${NODE} ui`, withCommand("flatpak", `case "$*" in *--app*) ;; *) echo 'no such remote' >&2; exit 1 ;; esac`));
    await app.shows("Press p to start from a stack");
    app.send("3");
    await app.shows("flatpak: flatpak failed (no such remote)");
    app.send("q");
    expect(await app.exit()).toBe(0);
  });

  it("treats a paste as text", async () => {
    const app = open();
    await app.shows("Press p to start from a stack");
    app.send("/\u001b[200~firefox\r\u001b[201~");
    await app.shows("/ firefox");
    expect(app.screen).not.toContain("unsaved");
    app.send("\u0003");
    expect(await app.exit()).toBe(0);
  });

  it("follows the size of the window", async () => {
    const app = open(`echo $$ > pid; exec ${NODE} ui`);
    await app.shows("Press p to start from a stack");
    await resize(50, 20);
    await app.shows("it is 50 by 20 now");
    app.send("q");
    expect(await app.exit()).toBe(0);
  });

  it("draws every line again when the window gets shorter, because the terminal scrolled", async () => {
    const app = open(`echo $$ > pid; exec ${NODE} ui base`);
    await app.shows("Base");
    app.send("3");
    await app.shows("To install");
    /** The screen made only of what came after `change`. */
    const drawnAfter = async (change: () => unknown): Promise<string[]> => {
      const start = app.output.length;
      await change();
      const screen = () => screenOf(app.output.slice(start));
      await app.until("the last line", () => screen()[23]?.includes("q quit") ?? false);
      return screen();
    };
    const resized = await drawnAfter(() => resize(COLUMNS, 24));
    expect(resized).toEqual(await drawnAfter(() => app.send("\u000c")));
    app.send("q");
    expect(await app.exit()).toBe(0);
  });

  it.each([
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const)("gives the terminal back on %s", async (signal, code) => {
    const app = open(`echo $$ > pid; exec ${NODE} ui`);
    await app.shows("Press p to start from a stack");
    process.kill(pid(), signal);
    expect(await app.exit()).toBe(code);
    expectRestored(app.output);
  });

  it("gives the terminal back before it reports a crash", async () => {
    // Stands in for a bug anywhere in the app.
    const trigger = lab.path("work", "crash-now");
    const crash = `import { existsSync } from "node:fs"; setInterval(() => { if (existsSync(${JSON.stringify(trigger)})) throw new Error("Something broke"); }, 20).unref();`;
    writeFileSync(lab.path("crash.mjs"), crash);
    const app = open(`exec '${process.execPath}' --import '${lab.path("crash.mjs")}' '${CLI}' ui`);
    await app.shows("Press p to start from a stack");
    writeFileSync(trigger, "");
    expect(await app.exit()).not.toBe(0);
    expectRestored(app.output);
    expect(app.output.indexOf("Something broke")).toBeGreaterThan(app.output.lastIndexOf(LEAVE_SCREEN));
  });

  it("stops with Ctrl+Z and comes back with fg", async () => {
    const app = open("exec sh -i", { ENV: "" });
    // Split, so what the shell echoes is not taken for its prompt.
    app.send("PS1='rea''dy> '\n");
    await app.until("the shell", () => app.output.includes("ready> "));
    app.send(`${NODE} ui\n`);
    await app.shows("Press p to start from a stack");
    app.send("\u001a");
    // Everything since the app last took the screen.
    const latest = () => app.output.slice(app.output.lastIndexOf(ENTER_SCREEN));
    const shell = () => latest().includes(LEAVE_SCREEN) && latest().includes("ready> ");
    await app.until("the shell to come back", shell);
    expect(latest()).toContain(SHOW_CURSOR);
    // Nobody tells a stopped app about its window.
    app.send("stty cols 80 rows 24\n");
    app.send("fg\n");
    await app.until("the app to draw again, at the new size", () => !shell() && (app.screen.split("\n")[23]?.includes("q quit") ?? false));
    expect(app.screen).toContain("Press p to start from a stack");
    expect(app.screen.split("\n").filter((line) => visibleWidth(line) > 80)).toEqual([]);
    app.send("q");
    await app.until("the shell after quitting", shell);
    app.send("exit\n");
    expect(await app.exit()).toBe(0);
  });

  it("runs a dry run on the normal screen and comes back", async () => {
    const app = open();
    await app.shows("Press p to start from a stack");
    app.send("/git\r ");
    await app.shows("Added Git");
    app.send("a");
    await app.shows("Apply to this machine");
    app.send("\r");
    await app.until("the script to finish", () => app.output.includes("Press any key to go back"));
    expectRestored(app.output.slice(0, app.output.lastIndexOf("Press any key")));
    expect(app.output).not.toContain("Not a dry run");
    app.send("x");
    // The script also checks the distro of whoever runs the tests, which may not be Arch.
    await app.until("the result", () => /Dry run finished|The dry run found a problem/.test(app.screen));
    expect(app.screen).toContain("Nothing was changed");
    app.send("\u0003");
    await app.shows("Quit with unsaved changes?");
    app.send("\u0003");
    expect(await app.exit()).toBe(130);
    expectRestored(app.output);
  });

  it("keeps the output of a run on screen until a key is pressed after it", async () => {
    const app = open(`exec ${NODE} ui base`, withCommand("curl", "sleep 1"));
    await app.shows("Base");
    app.send("a");
    await app.shows("Apply to this machine");
    app.send("\r");
    await app.until("the script to start", () => app.output.includes("Check this machine"));
    app.send("\r");
    await app.until("the script to finish", () => app.output.includes("Press any key to go back"));
    await new Promise((resolve) => setTimeout(resolve, 500));
    const after = () => app.output.slice(app.output.lastIndexOf("Press any key"));
    expect(after()).not.toContain(ENTER_SCREEN);
    app.send("x");
    await app.until("the app to come back", () => after().includes(ENTER_SCREEN));
    app.send("q");
    expect(await app.exit()).toBe(0);
  });

  it.each([
    ["the app", "ui base", "SIGTERM", 143],
    ["the app", "ui base", "SIGHUP", 129],
    ["apply", "apply base --dry-run", "SIGTERM", 143],
    ["apply", "apply base --dry-run", "SIGHUP", 129],
  ] as const)("takes the script with it when %s (%s) ends on %s", async (_, command, signal, code) => {
    const app = open(`echo $$ > pid; exec ${NODE} ${command}`, withCommand("curl", "sleep 1"));
    if (command.startsWith("ui")) {
      await app.shows("Base");
      app.send("a");
      await app.shows("Apply to this machine");
      app.send("\r");
    }
    await app.until("the script to start", () => app.output.includes("Check this machine"));
    process.kill(pid(), signal);
    expect(await app.exit()).toBe(code);
    expect(app.output).not.toContain("Summary");
    expect(readdirSync(lab.directory).filter((name) => name.startsWith("bootstack-apply-"))).toEqual([]);
  });

  it("opens without arguments, and works without colors or UTF-8", async () => {
    const app = open(`exec ${NODE}`, { NO_COLOR: "1", LANG: "C" });
    await app.shows("[1 Catalog]");
    expect(app.output.replace(/\u001b\[\?\d+[hl]|\u001b\[[\d;]*[HJKm]/g, "")).toMatch(/^[\x20-\x7e\r\n]*$/);
    app.send("q");
    expect(await app.exit()).toBe(0);
  });
});

describe("without a terminal", () => {
  it("says what to use instead", async () => {
    const { status, stdout, stderr } = await lab.bootstack(["ui"], { machine: "arch" });
    expect(status).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toContain("needs a terminal");
    expect(existsSync(lab.path("setup.json"))).toBe(false);
  });
});

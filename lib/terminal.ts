import { buildScan, createPlan, createProfile, type Profile } from "@bootstack/core";
import { askedAbout, initialState, type State, type View } from "../packages/cli/src/tui/state";
import { start } from "../packages/cli/src/tui/update";
import { render } from "../packages/cli/src/tui/view";

/*
 * The landing page shows the terminal app by running its own drawing code when
 * the site is built. There is no recording to keep up to date.
 */

export interface TerminalSpan {
  text: string;
  /** Name of a source color, when it has one. */
  source?: string;
  bold?: boolean;
  dim?: boolean;
  inverse?: boolean;
}
export type TerminalLine = TerminalSpan[];

const SOURCE_OF_COLOR: Record<string, string> = { "34": "native", "36": "vendor", "32": "flatpak", "33": "aur", "38;5;208": "snap", "31": "script" };

/** Turns the escape codes of our own output into spans. */
export function parseAnsi(line: string): TerminalLine {
  const spans: TerminalLine = [];
  let end = 0;
  const plain = (text: string) => (text ? spans.push({ text }) : 0);
  for (const match of line.matchAll(/\u001b\[([0-9;]+)m([^\u001b]*)\u001b\[0m/g)) {
    plain(line.slice(end, match.index));
    const codes: readonly string[] = (match[1] ?? "").match(/38;5;\d+|\d+/g) ?? [];
    const source = codes.map((code) => SOURCE_OF_COLOR[code]).find((name) => name !== undefined);
    spans.push({
      text: match[2] ?? "",
      ...(source ? { source } : {}),
      ...(codes.includes("1") ? { bold: true } : {}),
      ...(codes.includes("2") ? { dim: true } : {}),
      ...(codes.includes("7") ? { inverse: true } : {}),
    });
    end = match.index + match[0].length;
  }
  plain(line.slice(end));
  return spans;
}

/** A Fedora that was just installed, and the first things someone put on it. */
const NEW_MACHINE = { native: "firefox\ngit\nvim-enhanced\nhtop\ntmux\ncurl\nunzip\nfastfetch\nsteam\n", flatpak: "com.discordapp.Discord\norg.videolan.VLC\n" };

function machineView(state: State, profile: Profile): State {
  const { distro } = profile;
  const plan = createPlan(profile);
  const machine = {
    native: new Set(NEW_MACHINE.native.split("\n")),
    flatpak: new Set(NEW_MACHINE.flatpak.split("\n")),
    snap: new Set<string>(),
    script: new Set<string>(),
    steps: new Set<string>(),
  };
  const found = { machine, scan: buildScan({ distro, ...NEW_MACHINE }), steps: [], warnings: [], asked: askedAbout(plan) };
  return { ...state, machine: { distro, status: "ready", found, error: null } };
}

/** Where the cursor is in each view, on a row whose details say something. */
const CURSOR: Record<View, string> = { catalog: "app:vscode", plan: "task:repositories:vendor:vscode", machine: "app:docker" };

export function terminalFrame(view: View, columns: number, rows: number): TerminalLine[] {
  const profile = createProfile({
    name: "Desk",
    distro: "fedora",
    stacks: ["base", "terminal", "gaming"],
    apps: [{ id: "docker" }, { id: "vscode" }],
    steps: [
      { type: "service", name: "docker" },
      { type: "shell", shell: "zsh" },
    ],
  });
  const size = { columns, rows };
  const opened = initialState({ profile, path: "desk.json", machine: "fedora", webUrl: "https://example.com", size });
  const lists = { ...opened.lists, [view]: { key: CURSOR[view], index: 0, top: 0 } };
  const { state } = start({ ...machineView(opened, profile), view, lists });
  return render(state, { ...size, unicode: true, depth: 256 }).map(parseAnsi);
}

import { createProfile, type DistroId, type Profile } from "@bootstack/core";
import process from "node:process";
import { CliError, colorDepth, EXIT, hasUnicode } from "../output";
import { PROGRAM } from "../program";
import { runPlan } from "../run-script";
import { fileWriter, look } from "./run";
import { initialState, type Effect, type Event, type SaveApart, type State } from "./state";
import { backgroundFrom, clipboardSequence, Terminal } from "./terminal";
import { start, update } from "./update";
import { render } from "./view";

export interface TuiOptions {
  /** Setup to open. Without one it starts empty, for `distro`. */
  profile?: Profile;
  /** File it came from, which is where saving writes by default. */
  path?: string;
  /** Where saving goes by default when that file has to stay as it is. */
  apart?: SaveApart;
  distro: DistroId;
  /** The distro it runs on, or null when BootStack does not support it. */
  machine: DistroId | null;
  /** What there is to say about the setup before anything else. */
  notices?: readonly string[];
  webUrl: string;
}

/** Opens the full-screen app and resolves with the exit code. */
export function runTui({ profile, path, apart, distro, machine, notices = [], webUrl }: TuiOptions): Promise<number> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new CliError("The full-screen app needs a terminal", EXIT.usage, [`In scripts, use the other commands. See: ${PROGRAM} --help`]);
  }
  return new Promise((resolve, reject) => {
    const depth = colorDepth();
    const unicode = hasUnicode();
    const writeFiles = fileWriter(path ?? null);
    let background: "dark" | "light" | undefined;
    let done = false;
    let state: State;

    const paint = () => {
      if (!done) terminal.paint(render(state, { ...terminal.size, depth, unicode, ...(background ? { background } : {}) }));
    };
    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      terminal.close();
      settle();
    };
    /** Applies events without painting, so a burst of keys costs one repaint. */
    const apply = (event: Event) => {
      if (done) return;
      const result = update(state, event);
      state = result.state;
      result.effects.forEach(perform);
    };
    /** For events that arrive on their own. */
    const receive = (event: Event) => {
      apply(event);
      paint();
    };
    const guarded = (task: Promise<Event>) => void task.then(receive).catch((error: unknown) => finish(() => reject(error)));

    const perform = (effect: Effect): void => {
      switch (effect.type) {
        case "exit":
          return finish(() => resolve(effect.code));
        case "suspend":
          return terminal.suspend();
        case "redraw":
          return terminal.invalidate();
        case "copy":
          return terminal.write(clipboardSequence(effect.text));
        case "write":
          return apply(writeFiles(effect));
        case "look":
          return guarded(look(effect));
        case "apply":
          return guarded(applyPlan(terminal, effect));
      }
    };

    const terminal = new Terminal({
      input: (inputs) => {
        for (const input of inputs) {
          if (input.type === "reply") background = backgroundFrom(input.text) ?? background;
          else apply(input);
        }
        paint();
      },
      resize: () => {
        // A terminal that gets shorter scrolls, so nothing is where it was drawn.
        terminal.invalidate();
        receive({ type: "resize", ...terminal.size });
      },
      redraw: () => {
        terminal.invalidate();
        paint();
      },
      fail: (error) => finish(() => (error === null ? resolve(EXIT.cancelled) : reject(error))),
    });

    const first = start(initialState({ profile: profile ?? createProfile({ distro }), path: path ?? null, ...(apart ? { apart } : {}), machine, notices, webUrl, size: terminal.size }));
    state = first.state;
    terminal.open(depth === 256);
    paint();
    first.effects.forEach(perform);
  });
}

/** Runs the script on the normal screen, where sudo can ask and the output stays after leaving. */
async function applyPlan(terminal: Terminal, { plan, dryRun }: Extract<Effect, { type: "apply" }>): Promise<Event> {
  return terminal.lend(async (): Promise<Event> => {
    try {
      const run = await runPlan(plan, dryRun ? ["--dry-run"] : []);
      await terminal.waitForKey("\nPress any key to go back to BootStack ");
      process.stdout.write("\n");
      return { type: "applied", dryRun, run };
    } catch (error) {
      return { type: "not-applied", error: `The script did not start: ${error instanceof Error ? error.message : String(error)}` };
    }
  });
}

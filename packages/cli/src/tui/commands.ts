import type { Action, Profile } from "@bootstack/core";
import { visibleWidth } from "../output";
import { lastCall, planOf, type State } from "./state";
import { paragraph, span, type Line } from "./text";

/** Splits a command at the spaces outside of quotes. */
const wordsOf = (command: string): string[] => command.match(/(?:'[^']*'|\\.|[^\s'\\])+/g) ?? [command];

/** Continues with a backslash, so what is on screen can be pasted into a shell. */
function commandLines(command: string, width: number): string[] {
  if (visibleWidth(command) <= width) return [command];
  const lines: string[] = [];
  let line = "";
  for (const word of wordsOf(command)) {
    if (line !== "" && visibleWidth(line) + visibleWidth(word) + 3 > width) {
      lines.push(`${line} \\`);
      line = `  ${word}`;
    } else line = line === "" ? word : `${line} ${word}`;
  }
  return [...lines, line];
}

export function actionLines(action: Action, width: number): Line[] {
  if (action.type === "write") {
    return [
      ...paragraph(action.path, width, { lead: [span("write ", "dim")] }),
      ...action.content.split("\n").flatMap((line) => paragraph(line, width, { lead: [span("  > ", "dim")] })),
    ];
  }
  return commandLines(action.command, width - 2).flatMap((line, index) => paragraph(line, width, { lead: [span(index === 0 ? "$ " : "  ", "dim")] }));
}

interface CommandsPage {
  lines: readonly Line[];
  /** Line on which each task starts, by the key of its row in the plan. */
  starts: ReadonlyMap<string, number>;
}

/** Everything the script runs, from the first command to the last. */
export const commandsPage = lastCall((profile: Profile, width: number): CommandsPage => {
  const lines: Line[] = [];
  const starts = new Map<string, number>();
  planOf(profile).stages.forEach((stage, index) => {
    if (index > 0) lines.push([]);
    lines.push([span(`${index + 1}  ${stage.title}`, "bold")]);
    for (const task of stage.tasks) {
      starts.set(`task:${stage.id}:${task.id}`, lines.length);
      lines.push(...paragraph(`${task.title}${task.condition ? `. ${task.condition}` : ""}`, width, { ink: "dim", lead: [span("   ")] }));
      for (const action of task.actions) lines.push(...actionLines(action, width - 5).map((line) => [span("     "), ...line]));
    }
  });
  return { lines, starts };
});

/** Margin on both sides of a page. */
export const PAGE_MARGIN = 2;
export const pageWidth = ({ size }: Pick<State, "size">): number => Math.max(20, size.columns - 2 * PAGE_MARGIN);

/** Where to open the commands so that a task is on the first line. */
export const commandsPosition = (state: State, key: string | null): number => (key === null ? 0 : (commandsPage(state.profile, pageWidth(state)).starts.get(key) ?? 0));

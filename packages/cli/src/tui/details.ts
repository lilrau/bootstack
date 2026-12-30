import {
  CATALOG,
  describeDiff,
  DISTRO_LIST,
  getApp,
  packageText,
  sourceName,
  sourcePlace,
  sourcesFor,
  type DiffItem,
  type PlanItem,
  type PlanStep,
  type StageTask,
} from "@bootstack/core";
import { isUnchecked } from "../diff-view";
import { SOURCE_STYLE, visibleWidth } from "../output";
import { fixList } from "../plan-view";
import { actionLines } from "./commands";
import { stackNames } from "./menus";
import { customSource, focusedKey, focusedRow, itemsOfTask, rowsOf, stacksWith, type Row, type RowOf } from "./rows";
import { diffOfItem, openInsights, planOf, type State } from "./state";
import { fit, glyphs, paragraph, span, widthOf, type Glyphs, type Line } from "./text";
import { itemPackages } from "./words";

/** What there is to know about the row under the cursor. The most useful lines come first, because small terminals only show those. */

interface Page {
  state: State;
  width: number;
  set: Glyphs;
}

const text = ({ width }: Page, value: string, ink?: Parameters<typeof span>[1]): Line[] => paragraph(value, width, ink ? { ink } : {});
const marked = ({ width }: Page, mark: string, ink: Parameters<typeof span>[1], value: string): Line[] => paragraph(value, width, { lead: [span(`${mark} `, ink)] });

/** Name and description on one line when they fit. */
function titleLines(page: Page, name: string, description: string): Line[] {
  const line: Line = [span(name, "bold"), span(`  ${description}`)];
  return widthOf(line) <= page.width ? [line] : [[span(name, "bold")], ...text(page, description)];
}

function sourceLines({ state, width, set }: Page, item: PlanItem): Line[] {
  const { resolution } = item;
  if (!resolution) return [];
  const { source } = resolution;
  return paragraph(itemPackages(item), width, { lead: [span(`${set.cell} `, SOURCE_STYLE[source]), span(`${sourceName(source, state.profile.distro)}  `, SOURCE_STYLE[source])] });
}

function noticeLines(page: Page, item: PlanItem): Line[] {
  return [...item.notices.flatMap((notice) => marked(page, page.set.attention, "yellow", notice)), ...(item.note ? marked(page, page.set.arrow.slice(-1), "bold", item.note) : [])];
}

/** What to do about the row, with the key that does it. */
function insightLines(page: Page, row: Row): Line[] {
  const key = focusedKey(row);
  return openInsights(page.state)
    .filter((insight) => key !== null && insight.items.includes(key))
    .flatMap((insight) => [
      ...marked(page, page.set.attention, insight.kind === "conflict" ? "red" : "yellow", `${insight.title}. ${insight.why}`),
      ...(insight.fixes.length > 0 ? paragraph(fixList(insight.fixes), page.width, { lead: [span("  "), span("f ", "bold")] }) : []),
    ]);
}

/** Other places that have the app, with what is wrong with them. */
function otherSourceLines(page: Page, id: string, current: PlanItem): Line[] {
  const app = getApp(id);
  if (!app) return [];
  const others = sourcesFor(app, page.state.profile.distro).filter((source) => source.type !== current.resolution?.source);
  if (others.length === 0) return [];
  return [
    [],
    [span("Also from", "bold")],
    ...others.flatMap((source) => [
      ...paragraph(packageText(source), page.width, { lead: [span(`${page.set.hollow} `, SOURCE_STYLE[source.type]), span(`${sourceName(source.type, page.state.profile.distro)}  `)] }),
      ...(source.caveat ? paragraph(source.caveat, page.width, { ink: "dim", lead: [span("  ")] }) : []),
    ]),
  ];
}

/** For the catalog, where most apps are not part of the setup. */
function machineLines(page: Page, diff: DiffItem | null, chosen: boolean): Line[] {
  if (!diff || diff.status === "unavailable") return [];
  const there = diff.status !== "missing";
  const from = diff.source ? ` from ${sourcePlace(diff.source, page.state.profile.distro)}` : "";
  const text = chosen ? describeDiff(diff) : there ? `Installed on this machine${from}` : "Not on this machine";
  return marked(page, there ? page.set.cell : page.set.hollow, "bold", text);
}

function originLine({ state }: Page, id: string, chosen: boolean): string {
  const stacks = stacksWith(state.profile, id);
  if (stacks.length === 0) return chosen ? "Added by you" : "";
  return chosen ? `From the ${stackNames(stacks)} ${stacks.length === 1 ? "stack" : "stacks"}` : `Left out of ${stackNames(stacks)}`;
}

function appDetails(page: Page, row: RowOf<"app">): Line[] {
  const { app, item, chosen } = row;
  const origin = originLine(page, app.id, chosen);
  return [
    ...titleLines(page, app.name, app.description),
    ...sourceLines(page, item),
    ...(item.resolution ? [] : missingLines(page, item)),
    ...insightLines(page, row),
    ...noticeLines(page, item),
    ...(item.resolution ? text(page, item.reason.text, "dim") : []),
    ...(origin ? text(page, origin, "dim") : []),
    ...machineLines(page, diffOfItem(page.state, item), chosen),
    ...text(page, app.homepage, "dim"),
    ...otherSourceLines(page, app.id, item),
  ];
}

/** Why something cannot be installed, and where it could. */
function missingLines(page: Page, item: PlanItem): Line[] {
  const app = item.kind === "app" ? CATALOG.find((entry) => entry.id === item.id) : undefined;
  const elsewhere = app ? DISTRO_LIST.filter((distro) => distro.id !== page.state.profile.distro && sourcesFor(app, distro.id).length > 0).map((distro) => distro.shortName) : [];
  return [...marked(page, page.set.bad, "red", item.reason.text), ...(elsewhere.length > 0 ? text(page, `Available on ${elsewhere.join(", ")}`, "dim") : [])];
}

function itemDetails(page: Page, row: Row, item: PlanItem, diff: DiffItem | null): Line[] {
  const app = item.kind === "app" ? getApp(item.id) : undefined;
  return [
    ...titleLines(page, item.name, app?.description ?? "Your own package"),
    ...(diff ? marked(page, diff.status === "present" || diff.status === "elsewhere" ? page.set.cell : page.set.hollow, "bold", describeDiff(diff)) : []),
    ...(item.resolution ? [] : missingLines(page, item)),
    ...sourceLines(page, item),
    ...insightLines(page, row),
    ...noticeLines(page, item),
    ...(item.resolution ? text(page, item.reason.text, "dim") : []),
    ...(app ? text(page, app.homepage, "dim") : []),
    ...(app ? otherSourceLines(page, app.id, item) : []),
  ];
}

const commandsOf = (page: Page, task: StageTask): Line[] => task.actions.flatMap((action) => actionLines(action, page.width));

function taskDetails(page: Page, row: RowOf<"task">): Line[] {
  const { task, stage } = row;
  const plan = planOf(page.state.profile);
  const step = stage.id === "setup" ? plan.steps.find((entry) => entry.key === task.id) : undefined;
  const items = itemsOfTask(row, page.state.profile);
  const checks = task.actions.length === 0 ? "Only looks, and stops before anything changes when something is off" : "";
  return [
    ...text(page, task.title, "bold"),
    ...(task.condition ? text(page, task.condition, "dim") : []),
    ...(stage.id === "machine" && checks ? text(page, checks, "dim") : []),
    ...insightLines(page, row),
    ...(step?.notices ?? []).flatMap((notice) => marked(page, page.set.attention, "yellow", notice)),
    ...commandsOf(page, task),
    ...(items.length > 0 ? [[], ...itemLines(page, items)] : []),
  ];
}

function itemLines({ width, set }: Page, items: readonly PlanItem[]): Line[] {
  const names = Math.min(25, Math.max(...items.map((item) => visibleWidth(item.name)))) + 2;
  return items.flatMap((item) =>
    paragraph(itemPackages(item), width, { ink: "dim", lead: [span(`${set.cell} `, item.resolution ? SOURCE_STYLE[item.resolution.source] : "dim"), ...fit([span(item.name)], names, set.ellipsis)] }),
  );
}

function stepDetails(page: Page, row: Row, step: PlanStep, status: string): Line[] {
  const task = planOf(page.state.profile).stages.find((stage) => stage.id === "setup")?.tasks.find((entry) => entry.id === step.key);
  return [
    ...text(page, step.title, "bold"),
    ...text(page, status),
    ...insightLines(page, row),
    ...step.notices.flatMap((notice) => marked(page, page.set.attention, "yellow", notice)),
    ...(task ? commandsOf(page, task) : []),
  ];
}

function rowDetails(page: Page, row: Row): Line[] {
  const { state } = page;
  switch (row.kind) {
    case "app":
      return appDetails(page, row);
    case "own":
      return itemDetails(page, row, row.item, diffOfItem(state, row.item));
    case "offer":
      return [
        ...titleLines(page, row.name, "is not in the catalog"),
        ...text(page, "You can still add it as a package of your own. Its name is not checked, and it is not translated for other distros.", "dim"),
      ];
    case "insight":
      return [
        ...text(page, row.insight.title, "bold"),
        ...text(page, row.insight.why),
        [],
        ...row.insight.fixes.flatMap((fix, index) => paragraph(fix.label, page.width, { lead: [span(index === 0 ? "f " : "  ", "bold")] })),
      ];
    case "notice":
      return text(page, row.text);
    case "task":
      return taskDetails(page, row);
    case "missing-item":
      return itemDetails(page, row, row.item, null);
    case "missing-step":
      return [...text(page, row.step.title, "bold"), ...marked(page, page.set.bad, "red", row.step.reason ?? "Not available"), ...insightLines(page, row)];
    case "diff":
      return itemDetails(page, row, row.entry.item, row.entry.status === "unavailable" ? null : row.entry);
    case "step":
      return stepDetails(page, row, row.step, row.done ? "Done already, will be skipped" : isUnchecked(row.step) ? "Only running it can tell whether it is needed" : "Will be done after the packages");
    case "found-app": {
      const app = getApp(row.id);
      return [
        ...titleLines(page, row.name, app?.description ?? ""),
        ...paragraph(row.packages.join(" "), page.width, { lead: [span(`${page.set.cell} `, SOURCE_STYLE[row.source]), span(`${sourceName(row.source, page.state.profile.distro)}  `, SOURCE_STYLE[row.source])] }),
        ...text(page, "Installed here, but this setup would not bring it back", "dim"),
        ...(app ? text(page, app.homepage, "dim") : []),
      ];
    }
    case "found-package": {
      const source = customSource(row.custom);
      return [
        ...titleLines(page, row.custom.name, "is not in the catalog"),
        ...paragraph(sourceName(source, page.state.profile.distro), page.width, { ink: SOURCE_STYLE[source], lead: [span(`${page.set.cell} `, SOURCE_STYLE[source])] }),
        ...text(page, `Installed here. It can join the setup under the same name${source === "native" ? `, for distros that use ${row.custom.manager}` : ""}`, "dim"),
      ];
    }
    case "found-step":
      return [...text(page, row.step.title, "bold"), ...text(page, "Already so on this machine, but this setup would not bring it back", "dim")];
    case "text":
      return [
        ...(row.why === null ? [] : text(page, row.why)),
        ...row.next.flatMap(([key, what]) => paragraph(what, page.width, { lead: [span(`${key}  `, "bold")] })),
      ];
    case "heading":
      return [];
  }
}

export function detailsOf(state: State, width: number, unicode: boolean): Line[] {
  const row = focusedRow(state) ?? rowsOf(state).find((entry) => entry.kind === "text");
  return row ? rowDetails({ state, width, set: glyphs(unicode) }, row) : [];
}

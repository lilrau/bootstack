import { SOURCE_TYPES, sourceTag, type Profile, type SourceType } from "@bootstack/core";
import { plural, SOURCE_STYLE } from "../output";
import type { Cell } from "./rows";
import { planOf } from "./state";
import { gap, span, type Glyphs, type Line, type Span } from "./text";

/** One package: filled when it is in the setup, in the color of where it comes from. */
export function cellSpan({ source, filled }: Cell, set: Glyphs): Span {
  if (source === null) return span(filled ? set.bad : set.same, filled ? "red" : "dim");
  return span(filled ? set.cell : set.hollow, source === "setup" && !filled ? "dim" : SOURCE_STYLE[source]);
}

/** Cells in a row, joined where the color stays the same. */
export function strip(cells: readonly Cell[], set: Glyphs, width: number): Line {
  if (width <= 0) return [];
  if (cells.length > width) return [...strip(cells.slice(0, width - 1), set, width), span(set.ellipsis, "dim")];
  const result: Span[] = [];
  for (const cell of cells) {
    const next = cellSpan(cell, set);
    const last = result.at(-1);
    if (last && last.ink === next.ink) last.text += next.text;
    else result.push({ ...next });
  }
  return result;
}

/**
 * How many cells each group gets when there is not enough room for all of them.
 * The largest ones give way, because the small ones are the interesting ones.
 */
function shares(counts: readonly number[], room: number): number[] {
  const result = [...counts];
  for (let over = counts.reduce((sum, count) => sum + count, 0) - room; over > 0; over -= 1) {
    const most = Math.max(...result);
    if (most <= 1) break;
    result[result.indexOf(most)] = most - 1;
  }
  return result;
}

/** A group of cells. A shortened one ends in an ellipsis. */
const groupText = (mark: string, count: number, shown: number, set: Glyphs): string => (shown < count && shown > 1 ? mark.repeat(shown - 1) + set.ellipsis : mark.repeat(shown));

/** Packages by source, in the order of the sources. */
export function sourceStrip(sources: readonly (SourceType | null)[], set: Glyphs, width: number): Line {
  const groups = [...SOURCE_TYPES, null].map((source) => ({ source, count: sources.filter((other) => other === source).length })).filter((group) => group.count > 0);
  const shown = shares(groups.map((group) => group.count), width);
  return groups.map(({ source, count }, index) => {
    const { text, ink } = cellSpan({ source, filled: true }, set);
    return span(groupText(text, count, shown[index] ?? 0, set), ink);
  });
}

interface Segment {
  cells: number;
  mark: string;
  ink: Span["ink"];
  label: string;
}

/** The setup at a glance: its cells by source, each group followed by its count and name. */
export function sourceBar(profile: Profile, set: Glyphs, width: number): Line {
  const plan = planOf(profile);
  const segments: Segment[] = SOURCE_TYPES.filter((source) => plan.counts[source] > 0).map((source) => ({
    cells: plan.counts[source],
    mark: set.cell,
    ink: SOURCE_STYLE[source],
    label: `${plan.counts[source]} ${sourceTag(source, profile.distro)}`,
  }));
  const ready = plan.steps.filter((step) => step.status === "ready").length;
  if (ready > 0) segments.push({ cells: ready, mark: set.cell, ink: SOURCE_STYLE.setup, label: plural(ready, "step") });
  const missing = plan.counts.unavailable + plan.steps.length - ready;
  if (missing > 0) segments.push({ cells: 1, mark: set.bad, ink: "red", label: `${missing} not available` });

  const between = (index: number, size: number) => (index > 0 ? [gap(size)] : []);
  const labels = segments.reduce((sum, segment) => sum + segment.label.length + 3, -2);
  if (labels + segments.length <= width) {
    const shown = shares(segments.map((segment) => segment.cells), width - labels);
    return segments.flatMap(({ cells, mark, ink, label }, index): Line => [...between(index, 2), span(groupText(mark, cells, shown[index] ?? 0, set), ink), span(` ${label}`)]);
  }
  // With every source in use on a narrow screen only the names are left, in their colors.
  return segments.flatMap(({ ink, label }, index): Line => [...between(index, 1), span(label, ink)]);
}

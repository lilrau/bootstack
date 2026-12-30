"use client";

import { appSearch, CATALOG, customPackageError, distroSearch, DISTROS, getApp, packageText, searchEntry, STACKS, sourceName, sourcesFor, sourceTag, previewStack, type Coverage, type Plan, type Profile, type SourceType } from "@bootstack/core";
import { Check, CornerDownLeft, type LucideIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AppIcon, DistroIcon } from "@/components/brand-icon";
import { Cell } from "@/components/cell";
import { Dialog, PaletteContent } from "@/components/ui/dialog";
import { Keycap } from "@/components/ui/keycap";
import { searchPalette, withoutVerb, type PaletteEntry } from "@/lib/palette";
import { setup } from "@/lib/setup-store";
import { cn } from "@/lib/utils";
import type { AutomaticPlan } from "./filters";

export interface PaletteAction {
  id: string;
  label: string;
  keywords: string;
  icon: LucideIcon;
  /** The key that does the same outside the palette. */
  shortcut?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profile: Profile;
  plan: Plan;
  automatic: AutomaticPlan;
  selected: ReadonlySet<string>;
  coverage: readonly Coverage[];
  actions: readonly PaletteAction[];
}

interface Item extends PaletteEntry {
  icon: React.ReactNode;
  detail?: string | undefined;
  source?: SourceType | null;
  hint?: string | undefined;
  checked?: boolean;
  /** Stays open, so several apps can be added in a row. */
  keepOpen?: boolean;
  shortcut?: string | undefined;
  /** An app whose sources can be opened with the right arrow. */
  app?: string;
  run: () => void;
}

export function CommandPalette(props: CommandPaletteProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <PaletteContent title="Command palette">
        <PaletteBody {...props} />
      </PaletteContent>
    </Dialog>
  );
}

function PaletteBody({ onOpenChange, profile, plan, automatic, selected, coverage, actions }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  /** Looking at the sources of one app. */
  const [app, setApp] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const { distro } = profile;

  const items = useMemo((): Item[] => {
    const planned = new Map(plan.items.map((item) => [item.key, item]));
    const definition = app === null ? undefined : getApp(app);
    if (definition) {
      const pinned = profile.apps.find((entry) => entry.id === definition.id)?.source;
      const choice = (source: SourceType | null, label: string, detail: string | undefined, keywords: string): Item => ({
        id: `source:${source ?? "automatic"}`,
        group: `${definition.name} from`,
        label,
        search: searchEntry({ names: [label], tags: [keywords], packages: [], about: "" }),
        icon: <Cell source={source ?? "setup"} on={source !== null} className="mx-1" />,
        detail,
        checked: (pinned ?? null) === source && selected.has(definition.id),
        run: () => setup.setSource(definition.id, source),
      });
      return [
        choice(null, "Automatic", automatic.get(definition.id)?.reason.text, ""),
        ...sourcesFor(definition, distro).map((source) =>
          choice(source.type, sourceName(source.type, distro), source.caveat ?? packageText(source, { fullAddress: true }), source.type),
        ),
      ];
    }
    return [
      ...actions.map(
        (action): Item => ({
          id: action.id,
          group: "Actions",
          label: action.label,
          search: searchEntry({ names: [action.label], tags: action.keywords.split(" "), packages: [], about: "" }),
          icon: <action.icon aria-hidden className="size-4 stroke-[1.75] text-faint" />,
          shortcut: action.shortcut,
          run: action.run,
        }),
      ),
      ...STACKS.map((stack): Item => {
        const on = profile.stacks.includes(stack.id);
        const { added, shared } = previewStack(profile, stack.id);
        return {
          id: `stack:${stack.id}`,
          group: "Stacks",
          label: stack.name,
          search: searchEntry({ names: [stack.name], tags: ["stack", "preset"], packages: [], about: stack.description }),
          icon: <Cell source="setup" on={on} className="mx-0.5" />,
          detail: stack.description,
          hint: on ? "in your setup" : `+${added.length}${shared.length > 0 ? `, ${shared.length} shared` : ""}`,
          checked: on,
          keepOpen: true,
          run: () => setup.toggleStack(stack.id),
        };
      }),
      ...coverage.map((entry): Item => {
        const target = DISTROS[entry.distro];
        return {
          id: `distro:${entry.distro}`,
          group: "Switch distro",
          label: target.name,
          search: distroSearch(target),
          icon: <DistroIcon id={entry.distro} />,
          detail: target.derivativesLabel,
          hint: entry.total > 0 ? `${entry.ready} of ${entry.total}` : undefined,
          checked: entry.distro === distro,
          run: () => setup.setDistro(entry.distro),
        };
      }),
      ...CATALOG.map((definition): Item => {
        const item = planned.get(`app:${definition.id}`) ?? automatic.get(definition.id);
        const resolution = item?.resolution ?? null;
        return {
          id: `app:${definition.id}`,
          group: "Apps",
          label: definition.name,
          search: appSearch(definition),
          icon: <AppIcon id={definition.id} name={definition.name} className="size-[18px]" />,
          detail: definition.description,
          source: resolution?.source ?? null,
          hint: resolution ? sourceTag(resolution.source, distro) : "unavailable",
          checked: selected.has(definition.id),
          keepOpen: true,
          app: definition.id,
          run: () => setup.toggleApp(definition.id),
        };
      }),
    ];
  }, [app, plan, profile, automatic, selected, coverage, actions, distro]);

  const groups = useMemo(() => {
    const trimmed = query.trim();
    // With nothing typed, 250 apps would only bury the rest.
    const found = searchPalette(trimmed, trimmed === "" && app === null ? items.filter((item) => item.group !== "Apps") : items);
    const name = withoutVerb(trimmed);
    const known = found.some((group) => group.entries.some((item) => item.label.toLowerCase() === name.toLowerCase() || item.id === `app:${name}`));
    if (app === null && name !== "" && !known && customPackageError("native", name) === null) {
      const custom: Item = {
        id: "custom",
        group: "Not in the catalog",
        label: `Add "${name}" by its package name`,
        icon: <Cell source="native" className="mx-0.5" />,
        hint: sourceTag("native", distro),
        source: "native",
        search: searchEntry({ names: [], tags: [], packages: [], about: "" }),
        run: () => setup.addCustom({ manager: DISTROS[distro].manager, name }),
      };
      return [...found, { group: custom.group, entries: [custom] }];
    }
    return found;
  }, [items, query, app, distro]);

  const flat = groups.flatMap((group) => group.entries);
  const index = Math.min(active, flat.length - 1);
  const current = flat[index];

  useEffect(() => {
    list.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const go = (next: string | null) => {
    setApp(next);
    setQuery("");
    setActive(0);
  };
  const run = (item: Item) => {
    // First, because the action may open a dialog in place of this one.
    if (app === null && !item.keepOpen) onOpenChange(false);
    item.run();
    if (app !== null) go(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const atEnd = input.selectionStart === query.length && input.selectionEnd === query.length;
    const move = (to: number) => setActive((to + flat.length) % Math.max(1, flat.length));
    const keys: Record<string, (() => void) | undefined> = {
      ArrowDown: () => move(index + 1),
      ArrowUp: () => move(index - 1),
      ...(event.ctrlKey ? { n: () => move(index + 1), p: () => move(index - 1) } : {}),
      PageDown: () => setActive(Math.min(flat.length - 1, index + 8)),
      PageUp: () => setActive(Math.max(0, index - 8)),
      Enter: current ? () => run(current) : undefined,
      ArrowRight: atEnd && current?.app ? () => go(current.app ?? null) : undefined,
      ...(app !== null && query === "" ? { Backspace: () => go(null), ArrowLeft: () => go(null) } : {}),
    };
    const action = keys[event.key];
    if (!action || event.nativeEvent.isComposing) return;
    event.preventDefault();
    action();
  };

  const positions = new Map(flat.map((item, position) => [item.id, position]));
  return (
    <>
      <div className="flex h-14 shrink-0 items-center gap-3 border-b px-4">
        {app === null ? null : (
          <button type="button" onClick={() => go(null)} className="flex h-7 items-center gap-1.5 rounded-[4px] bg-fill-strong px-2 text-[13px]">
            <AppIcon id={app} name={getApp(app)?.name ?? app} className="size-4" />
            {getApp(app)?.name}
          </button>
        )}
        <input
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          {...(current ? { "aria-activedescendant": `${listId}-${index}` } : {})}
          aria-label={app === null ? "Search apps, stacks, distros and actions" : "Choose a source"}
          placeholder={app === null ? "Add an app, switch distro, copy the script" : "Choose a source"}
          value={query}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-faint"
        />
        <Keycap keys="Esc" className="hidden sm:inline-flex" />
      </div>
      <div ref={list} id={listId} role="listbox" aria-label="Results" className="scrollbar-thin relative min-h-0 flex-1 overflow-y-auto p-2">
        {groups.map(({ group, entries }) => (
          <div key={group} role="group" aria-labelledby={`${listId}-${group}`} className="pb-1">
            <p id={`${listId}-${group}`} className="px-2.5 pt-2 pb-1 text-xs text-faint">
              {group}
            </p>
            {entries.map((item) => {
              const own = positions.get(item.id) ?? 0;
              const highlighted = own === index;
              return (
                <div
                  key={item.id}
                  id={`${listId}-${own}`}
                  data-index={own}
                  data-source={item.source ?? undefined}
                  role="option"
                  aria-selected={highlighted}
                  onPointerMove={() => (highlighted ? undefined : setActive(own))}
                  onClick={() => run(item)}
                  className={cn("flex h-10 cursor-pointer items-center gap-3 rounded-[4px] px-2.5 text-sm", highlighted && "bg-fill-strong")}
                >
                  <span className="flex w-5 shrink-0 justify-center">{item.icon}</span>
                  <span className="min-w-0 shrink-0 truncate font-medium">{item.label}</span>
                  <span className="hidden min-w-0 flex-1 truncate text-[13px] text-faint sm:block">{item.detail}</span>
                  <span className="ml-auto flex shrink-0 items-center gap-2">
                    {item.hint ? <span className={cn("font-mono text-[11px]", item.source ? "text-src-text" : "text-faint")}>{item.hint}</span> : null}
                    {item.checked ? <Check aria-label="Chosen" className="size-4 stroke-2" /> : null}
                    {item.shortcut ? <Keycap keys={item.shortcut} /> : null}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
        {flat.length === 0 ? <p className="px-2.5 py-8 text-center text-sm text-faint">Nothing matches &quot;{query.trim()}&quot;</p> : null}
      </div>
      <div className="hidden h-9 shrink-0 items-center gap-4 border-t px-4 text-xs text-faint sm:flex">
        <span className="flex items-center gap-1.5">
          <CornerDownLeft aria-hidden className="size-3.5" />
          {current ? (current.checked && current.keepOpen ? "Remove" : current.app || current.keepOpen || app !== null ? "Choose" : "Run") : "Choose"}
        </span>
        {current?.app ? <span>→ Choose its source</span> : null}
        {app !== null ? <span>← Back</span> : null}
        {current?.app && automatic.get(current.app)?.resolution ? (
          <span className="ml-auto truncate font-mono text-[11px]">{packageText((plan.items.find((item) => item.id === current.app) ?? automatic.get(current.app))?.resolution ?? { packages: [] })}</span>
        ) : null}
      </div>
    </>
  );
}

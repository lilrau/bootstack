"use client";

import { analyze, countItems, coverage as coverageOf, effectiveApps, isEmptySetup, type StepType } from "@bootstack/core";
import { ArrowLeftRight, Archive, Copy, Download, FileJson, FileText, Keyboard, Link2, ListOrdered, ListTree, Redo2, ScrollText, SunMoon, Trash2, Undo2, X } from "lucide-react";
import { useTheme } from "next-themes";
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { toast } from "sonner";
import { Cell } from "@/components/cell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, SheetContent } from "@/components/ui/dialog";
import { copyText, downloadFile, isApple } from "@/lib/browser";
import { downloadRepository, downloadSetupFile, setupFile } from "@/lib/exports";
import { followFocus, recoverFocus } from "@/lib/focus";
import { setup, watchAddress, watchOtherTabs, type SetupState } from "@/lib/setup-store";
import { useMediaQuery } from "@/lib/use-media-query";
import { usePlan, useSetup } from "@/lib/use-setup";
import { useShortcuts } from "@/lib/use-shortcuts";
import { checkboxId } from "./app-row";
import { Catalog, groupId, SEARCH_ID } from "./catalog";
import { CatalogMap } from "./catalog-map";
import { CommandPalette, type PaletteAction } from "./command-palette";
import { filterCatalog, resolveCatalog, type CatalogFilters } from "./filters";
import { Header } from "./header";
import { ImportDialog, IssueList } from "./import-dialog";
import { STEP_ICONS } from "./part-icon";
import { PreferencesDialog } from "./preferences-dialog";
import { SetupPanel, TABS, type PanelTab } from "./setup-panel";
import { ShareDialog } from "./share-dialog";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { BuilderSkeleton } from "./skeleton";
import { StackList, StackStrip } from "./stacks";
import { StepDialog, STEP_KINDS } from "./step-dialog";

export function Builder() {
  const state = useSetup();
  return state ? <LoadedBuilder state={state} /> : <BuilderSkeleton />;
}

const PROBLEMS = {
  link: "The setup in that link could not be opened. Yours is untouched",
  storage: "The setup stored in this browser could not be read, so this is a new one",
} as const;

type Overlay = "palette" | "import" | "share" | "preferences" | "shortcuts" | null;

/** Turns store events into toasts. Small ones are only read out: the page already shows them. */
function useEventToasts(event: SetupState["event"]) {
  useEffect(() => {
    if (!event || event.quiet) return;
    toast(event.message, {
      id: "setup-event",
      duration: event.undoable ? 8_000 : 4_000,
      ...(event.detail ? { description: event.detail } : { description: undefined }),
      action: event.undoable ? { label: "Undo", onClick: () => setup.undo() } : undefined,
    });
  }, [event]);
}

/** Which category is at the top of the list, for the map. */
function useCurrentGroup(groups: string): string | null {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.group ?? "";
          if (entry.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        setCurrent(groups.split(" ").find((id) => visible.has(id)) ?? null);
      },
      // A band just under the sticky search.
      { rootMargin: "-120px 0px -70% 0px" },
    );
    for (const section of document.querySelectorAll("[data-group]")) observer.observe(section);
    return () => observer.disconnect();
  }, [groups]);
  return current;
}

function LoadedBuilder({ state }: { state: SetupState }) {
  const { profile, event, problem, saved, dismissed } = state;
  const [filters, setFilters] = useState<CatalogFilters>({ query: "", onlySelected: false });
  const [tab, setTab] = useState<PanelTab>("plan");
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [dropped, setDropped] = useState("");
  const [editing, setEditing] = useState<{ type: StepType; key?: string } | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const { resolvedTheme, setTheme } = useTheme();
  const wide = useMediaQuery("(min-width: 1024px)");
  const listRef = useRef<HTMLDivElement>(null);
  const [modifier] = useState(() => (isApple() ? "⌘" : "Ctrl"));
  useEventToasts(event);
  // Coming from another page of the site, the address only changes after the first render.
  useEffect(
    () =>
      watchAddress(() => {
        setDropped("");
        setOverlay("import");
      }),
    [],
  );
  useEffect(() => watchOtherTabs(), []);
  useEffect(() => followFocus(), []);
  // Every edit renders again, and may take the focused control with it.
  useEffect(() => recoverFocus());

  // ---- Derived from the setup

  const plan = usePlan(profile);
  const { distro, preferences } = profile;
  const automatic = useMemo(() => resolveCatalog(distro, preferences), [distro, preferences]);
  const selected = useMemo(() => new Set(effectiveApps(profile).map((app) => app.id)), [profile]);
  const sources = useMemo(() => new Map(plan.items.map((item) => [item.id, item.resolution?.source ?? null])), [plan]);
  const later = useDeferredValue(profile);
  const coverage = useMemo(() => coverageOf(later), [later]);
  const advice = useMemo(() => analyze(profile, plan), [profile, plan]);
  const insights = useMemo(() => advice.filter((insight) => !dismissed.has(insight.id)), [advice, dismissed]);
  const empty = isEmptySetup(profile);

  const query = useDeferredValue(filters.query);
  const { onlySelected } = filters;
  const groups = useMemo(() => filterCatalog({ query, onlySelected }, selected), [query, onlySelected, selected]);
  const current = useCurrentGroup(groups.map((group) => group.id).join(" "));

  // ---- Moving around the list

  const focusApp = (id: string | undefined) => {
    const input = id === undefined ? null : document.getElementById(checkboxId(id));
    // Focus makes it the active row.
    input?.focus({ preventScroll: true });
    input?.closest("li")?.scrollIntoView({ block: "nearest" });
  };
  const visible = groups.flatMap((group) => group.apps.map((app) => app.id));
  const move = (offset: number) => {
    const index = active === null ? -1 : visible.indexOf(active);
    // From elsewhere, the first press lands on the app last visited instead of skipping it.
    const inList = document.activeElement?.id === (active === null ? "" : checkboxId(active));
    focusApp(index === -1 ? visible[0] : inList ? visible[Math.min(visible.length - 1, Math.max(0, index + offset))] : visible[index]);
  };
  /** Arrows also belong to radio buttons and to whatever scrolls. */
  const moveByArrow = (offset: number) => {
    const focused = document.activeElement;
    if (focused && focused !== document.body && !(focused.closest("main") && focused instanceof HTMLInputElement && focused.type === "checkbox")) return false;
    move(offset);
  };
  const destination = useRef<string | null>(null);
  const jump = useCallback((id: string) => {
    destination.current = id;
    setFilters({ query: "", onlySelected: false });
  }, []);
  useLayoutEffect(() => {
    // The list catches up with the search a little later, and only then has the category.
    if (destination.current === null || query !== "" || onlySelected) return;
    document.getElementById(groupId(destination.current))?.scrollIntoView({ block: "start" });
    destination.current = null;
  }, [filters, query, onlySelected]);
  const moveGroup = (offset: number) => {
    const index = groups.findIndex((group) => group.apps.some((app) => app.id === active));
    const group = groups[Math.min(groups.length - 1, Math.max(0, index + offset))];
    if (!group) return;
    document.getElementById(groupId(group.id))?.scrollIntoView({ block: "start" });
    focusApp(group.apps[0]?.id);
  };
  const toggleDetails = useCallback((id: string) => {
    setActive(id);
    setExpanded((open) => (open === id ? null : id));
  }, []);
  const focusSearch = () => {
    const input = document.getElementById(SEARCH_ID);
    if (input instanceof HTMLInputElement) input.select();
    input?.focus();
  };

  // ---- Actions, shared by the palette and the single keys

  const copyScript = async () => {
    if (await copyText(setupFile("script", profile, plan).content)) toast("Script copied", { id: "setup-event", description: undefined, action: undefined });
    else toast.error("The browser refused to copy. Open the Script tab and copy it from there", { id: "setup-event", description: undefined, action: undefined });
  };
  const show = (next: PanelTab) => {
    setTab(next);
    if (!wide) openSheet();
  };
  const openSheet = () => {
    // It would lie over the buttons of the sheet.
    toast.dismiss("setup-event");
    setSheetOpen(true);
  };
  const openImport = useCallback(() => {
    setDropped("");
    setOverlay("import");
  }, []);
  const openShare = useCallback(() => setOverlay("share"), []);
  const openPalette = useCallback(() => setOverlay("palette"), []);
  const action = (id: string, label: string, icon: PaletteAction["icon"], keywords: string, run: () => void, shortcut?: string): PaletteAction => ({ id, label, icon, keywords, run, ...(shortcut ? { shortcut } : {}) });
  const actions: PaletteAction[] = [
    ...(empty
      ? []
      : [
          action("copy", "Copy script", Copy, "sh bash clipboard install", () => void copyScript(), "C"),
          action("download", "Download script", Download, "sh bash save install export", () => downloadSetupFile("script", profile, plan), "D"),
          action("share", "Share link", Link2, "url copy send", openShare, "S"),
          action("repository", "Export repository for GitHub", Archive, "zip git bundle download readme dotfiles", () => downloadRepository(profile)),
          action("json", "Download setup.json", FileJson, "export profile save", () => downloadSetupFile("json", profile, plan)),
          action("readme", "Download README.md", FileText, "export markdown github", () => downloadSetupFile("readme", profile, plan)),
        ]),
    action("import", "Import or compare", ArrowLeftRight, "paste pacman apt dnf list diff open json", openImport, "I"),
    ...TABS.map((entry, index) => action(`show-${entry.id}`, `Show ${entry.id === "plan" ? "the plan" : entry.label}`, entry.id === "plan" ? ListTree : ScrollText, "view tab", () => show(entry.id), String(index + 1))),
    ...STEP_KINDS.map((kind) => action(`step-${kind.type}`, kind.label, STEP_ICONS[kind.type], `step after ${kind.detail}`, () => setEditing({ type: kind.type }))),
    action("sources", "Change source order", ListOrdered, "preferences settings prefer flatpak aur snap", () => setOverlay("preferences")),
    ...(state.past.length > 0 ? [action("undo", "Undo", Undo2, "back revert", () => setup.undo(), "U")] : []),
    ...(state.future.length > 0 ? [action("redo", "Redo", Redo2, "again", () => setup.redo())] : []),
    action("theme", "Switch theme", SunMoon, "dark light mode color", () => setTheme(resolvedTheme === "dark" ? "light" : "dark")),
    action("shortcuts", "Keyboard shortcuts", Keyboard, "help keys", () => setOverlay("shortcuts"), "?"),
    ...(empty ? [] : [action("clear", "Clear setup", Trash2, "delete reset empty new start over", () => setup.clear())]),
  ];

  useShortcuts({
    // Other dialogs hold something half written.
    "mod+k": () => {
      if (editing === null && (overlay === null || overlay === "palette")) setOverlay(overlay === null ? "palette" : null);
    },
    "mod+z": () => setup.undo(),
    "mod+shift+z": () => setup.redo(),
    "/": focusSearch,
    j: () => move(1),
    k: () => move(-1),
    ArrowDown: () => moveByArrow(1),
    ArrowUp: () => moveByArrow(-1),
    "]": () => moveGroup(1),
    "[": () => moveGroup(-1),
    u: () => setup.undo(),
    U: () => setup.redo(),
    i: openImport,
    s: empty ? undefined : openShare,
    c: empty ? undefined : () => void copyScript(),
    d: empty ? undefined : () => downloadSetupFile("script", profile, plan),
    "?": () => setOverlay("shortcuts"),
    ...Object.fromEntries(TABS.map((entry, index) => [String(index + 1), () => show(entry.id)])),
  });

  const onDrop = async (dropEvent: DragEvent) => {
    const file = dropEvent.dataTransfer.files[0];
    if (!file) return;
    dropEvent.preventDefault();
    setDropped(await file.text());
    setOverlay("import");
  };

  // The panel is memoized: whatever is made anew here draws the whole plan again.
  const panel = {
    profile,
    plan,
    insights,
    hidden: advice.length - insights.length,
    tab,
    onTab: setTab,
    onEditStep: setEditing,
    onShare: openShare,
    onImport: openImport,
    onPalette: openPalette,
    modifier,
    saved,
  };
  const close = (open: boolean) => (open ? undefined : setOverlay(null));
  const stacks = { profile, automatic, selected };

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh lg:overflow-hidden" onDragOver={(dragEvent) => dragEvent.preventDefault()} onDrop={(dropEvent) => void onDrop(dropEvent)}>
      <Header
        distro={distro}
        coverage={coverage}
        modifier={modifier}
        canUndo={state.past.length > 0}
        canRedo={state.future.length > 0}
        empty={empty}
        onPalette={openPalette}
        onImport={openImport}
        onShare={openShare}
      />
      <h1 className="sr-only">Build your Linux setup</h1>
      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_420px] xl:grid-cols-[248px_minmax(0,1fr)_440px] 2xl:grid-cols-[264px_minmax(0,1fr)_500px]">
        <aside aria-label="Stacks and categories" className="scrollbar-thin relative hidden overflow-y-auto border-r pb-6 xl:block">
          <StackList {...stacks} />
          <h2 className="px-5 pt-5 pb-1 text-[13px] font-semibold">Catalog</h2>
          <CatalogMap automatic={automatic} selected={selected} sources={sources} current={query.trim() === "" ? current : null} onJump={jump} />
        </aside>

        <main
          id="content"
          tabIndex={-1}
          className="scrollbar-thin relative min-w-0 bg-panel outline-none lg:overflow-y-auto"
          onKeyDown={(keyEvent) => {
            if (keyEvent.key !== "Enter" || !(keyEvent.target instanceof HTMLInputElement) || keyEvent.target.type !== "checkbox" || active === null) return;
            keyEvent.preventDefault();
            toggleDetails(active);
          }}
        >
          {problem ? (
            <div role="alert" className="flex items-start gap-3 border-b px-4 py-4 lg:px-5">
              <div className="min-w-0 flex-1">
                <p className="mb-1 text-sm font-medium">{PROBLEMS[problem.from]}</p>
                <IssueList issues={problem.errors} />
                {problem.text === undefined ? null : (
                  <Button variant="outline" size="sm" className="mt-3" onClick={() => downloadFile("bootstack-unreadable.json", problem.text ?? "", "application/json")}>
                    <Download />
                    Download what was stored
                  </Button>
                )}
              </div>
              <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => setup.dismissProblem()}>
                <X />
              </Button>
            </div>
          ) : null}
          <div className="border-b xl:hidden">
            <StackStrip {...stacks} />
          </div>
          <Catalog
            profile={profile}
            plan={plan}
            automatic={automatic}
            selected={selected}
            groups={groups}
            filters={filters}
            onFilter={setFilters}
            active={active}
            expanded={expanded}
            onFocusApp={setActive}
            onToggleDetails={toggleDetails}
            listRef={listRef}
          />
        </main>

        {wide ? (
          <aside aria-label="Your setup" className="min-h-0 border-l">
            <SetupPanel {...panel} />
          </aside>
        ) : null}
      </div>

      {wide ? null : (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-page p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] short:py-1.5">
          <button type="button" onClick={openSheet} className="flex h-12 w-full short:h-9 items-center gap-3 rounded-md bg-ink px-4 text-left text-page">
            <span className="flex-1 text-base font-medium">{empty ? "Your setup is empty" : `See the plan for ${countItems(plan.items)}`}</span>
            <span aria-hidden className="flex max-w-24 flex-wrap justify-end gap-0.5">
              {plan.items.slice(0, 24).map((item) => (
                <Cell key={item.key} source={item.resolution?.source ?? null} className="size-2" />
              ))}
            </span>
          </button>
          <Dialog open={sheetOpen} onOpenChange={setSheetOpen}>
            <SheetContent title="Your setup">
              <SetupPanel
                {...panel}
                action={
                  <DialogClose asChild>
                    <Button variant="ghost" size="icon" aria-label="Close" className="-mr-2">
                      <X />
                    </Button>
                  </DialogClose>
                }
              />
            </SheetContent>
          </Dialog>
        </div>
      )}

      {/* Without `aria-live`, an open dialog would hide it. Toasts speak for themselves. */}
      <p className="sr-only" role="status" aria-live="polite" data-testid="announcer">
        {event?.quiet ? `${event.message}${event.detail ? `. ${event.detail}` : ""}` : ""}
      </p>
      <CommandPalette open={overlay === "palette"} onOpenChange={close} profile={profile} plan={plan} automatic={automatic} selected={selected} coverage={coverage} actions={actions} />
      <ImportDialog profile={profile} open={overlay === "import"} onOpenChange={close} initial={dropped} />
      <ShareDialog profile={profile} open={overlay === "share"} onOpenChange={close} />
      <PreferencesDialog profile={profile} open={overlay === "preferences"} onOpenChange={close} />
      <ShortcutsDialog open={overlay === "shortcuts"} onOpenChange={close} modifier={modifier} />
      <StepDialog editing={editing} steps={profile.steps} distro={distro} onClose={() => setEditing(null)} />
    </div>
  );
}

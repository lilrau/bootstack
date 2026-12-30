"use client";

import { countItems, DISTROS, isEmptySetup, LIMITS, scriptFilename, sourceName, SOURCE_TYPES, type Insight, type Plan, type Profile, type StepType } from "@bootstack/core";
import { Archive, ChevronUp, Download, FileJson, FileText, Link2, ScrollText, Trash2 } from "lucide-react";
import { memo, useMemo, type KeyboardEvent, type ReactNode } from "react";
import { Cell } from "@/components/cell";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Keycap } from "@/components/ui/keycap";
import { downloadRepository, downloadSetupFile, setupFile, type FileId } from "@/lib/exports";
import { firstStepLine } from "@/lib/highlight";
import { plural, setup } from "@/lib/setup-store";
import { cn } from "@/lib/utils";
import { FileView } from "./file-view";
import { PlanView } from "./plan-view";
import { AddStepMenu } from "./step-dialog";

export type PanelTab = "plan" | FileId;
export const TABS: readonly { id: PanelTab; label: string }[] = [
  { id: "plan", label: "Plan" },
  { id: "script", label: "Script" },
  { id: "json", label: "JSON" },
  { id: "readme", label: "README" },
];

interface SetupPanelProps {
  profile: Profile;
  plan: Plan;
  insights: readonly Insight[];
  hidden: number;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onEditStep: (step: { type: StepType; key?: string }) => void;
  onShare: () => void;
  onImport: () => void;
  onPalette: () => void;
  /** The key that opens the palette together with K. */
  modifier: string;
  /** False when the browser refuses to store the setup. */
  saved: boolean;
  /** A close button, inside the sheet on small screens. */
  action?: ReactNode;
}

export const SetupPanel = memo(function SetupPanel({ profile, plan, insights, hidden, tab, onTab, onEditStep, onShare, onImport, onPalette, modifier, saved, action }: SetupPanelProps) {
  const empty = isEmptySetup(profile);
  const file = useMemo(() => (tab === "plan" ? null : setupFile(tab, profile, plan)), [tab, profile, plan]);

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="setup-panel">
      <header className="px-5 pt-4">
        <div className="flex items-center gap-2">
          <input
            aria-label="Setup name"
            value={profile.name}
            maxLength={LIMITS.name}
            spellCheck={false}
            onChange={(event) => setup.rename(event.target.value)}
            onBlur={(event) => {
              const name = event.target.value.trim();
              setup.rename(name === "" ? "My setup" : name);
            }}
            className="-mx-2 min-w-0 flex-1 truncate rounded-[4px] bg-transparent px-2 py-1 text-xl font-semibold hover:bg-fill"
          />
          {action}
        </div>
        <p className="text-[13px] text-faint" data-testid="setup-summary">
          {empty ? DISTROS[plan.distro].name : `${countItems(plan.items)}${plan.steps.length > 0 ? `, ${plural(plan.steps.length, "step")}` : ""} for ${DISTROS[plan.distro].name}`}
        </p>
        {saved ? null : <p className="mt-1 text-[13px] text-danger">This browser does not store the setup. Download the JSON file to keep it</p>}
        <StackBar plan={plan} />
        <div role="tablist" aria-label="Views of the setup" className="-mx-5 mt-4 flex gap-1 border-b px-3" onKeyDown={(event) => moveTab(event, tab, onTab)}>
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-selected={tab === id}
              aria-controls="setup-view"
              tabIndex={tab === id ? 0 : -1}
              onClick={() => onTab(id)}
              className={cn(
                "relative h-9 px-2 text-sm transition-colors focus-visible:-outline-offset-2",
                tab === id ? "font-semibold after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:bg-ink" : "text-faint hover:text-ink",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </header>
      <div role="tabpanel" id="setup-view" aria-labelledby={`tab-${tab}`} className="flex min-h-0 flex-1 flex-col">
        {/* With a key, another file is a new view. In the old one, its position would be cut to the length of the file before. */}
        {file ? (
          <FileView key={file.id} id={file.id} name={file.name} content={file.content} start={file.id === "script" ? firstStepLine(file.content) : 0} />
        ) : (
          <div className="scrollbar-thin relative min-h-0 flex-1 overflow-y-auto">
            {empty ? <EmptyPlan onEditStep={onEditStep} onImport={onImport} onPalette={onPalette} modifier={modifier} /> : <PlanView plan={plan} insights={insights} hidden={hidden} onEditStep={onEditStep} />}
          </div>
        )}
      </div>
      {empty ? null : <PanelFooter profile={profile} plan={plan} tab={tab} onShare={onShare} />}
    </div>
  );
});

function moveTab(event: KeyboardEvent<HTMLElement>, tab: PanelTab, onTab: (tab: PanelTab) => void) {
  const offset = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (offset === undefined) return;
  event.preventDefault();
  const index = TABS.findIndex((entry) => entry.id === tab);
  const next = TABS[(index + offset + TABS.length) % TABS.length];
  if (!next) return;
  onTab(next.id);
  document.getElementById(`tab-${next.id}`)?.focus();
}

/** The setup as a row of squares, grouped by where they come from, and the same in words. */
function StackBar({ plan }: { plan: Plan }) {
  const groups = SOURCE_TYPES.map((source) => ({ source, items: plan.items.filter((item) => item.resolution?.source === source) })).filter((group) => group.items.length > 0);
  const unavailable = plan.items.filter((item) => !item.resolution);
  const small = plan.items.length > 60;
  if (plan.items.length === 0) return null;
  return (
    <>
      <div aria-hidden className="mt-3 flex flex-wrap gap-[3px]">
        {[...groups.flatMap((group) => group.items), ...unavailable].map((item) => (
          <span key={item.key} title={item.name} className="animate-cell-in">
            <Cell source={item.resolution?.source ?? null} className={cn("block", small ? "size-2" : "size-3")} />
          </span>
        ))}
      </div>
      <ul aria-label="Where packages come from" className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-soft">
        {groups.map(({ source, items }) => (
          <li key={source} className="flex items-center gap-1.5">
            <Cell source={source} className="size-2" />
            <span className="font-mono text-[11px]">{items.length}</span> {sourceName(source, plan.distro)}
          </li>
        ))}
        {unavailable.length > 0 ? (
          <li className="flex items-center gap-1.5">
            <Cell source={null} className="size-2" />
            <span className="font-mono text-[11px]">{unavailable.length}</span> not available
          </li>
        ) : null}
      </ul>
    </>
  );
}

function EmptyPlan({ onEditStep, onImport, onPalette, modifier }: Pick<SetupPanelProps, "onEditStep" | "onImport" | "onPalette" | "modifier">) {
  return (
    <div className="px-5 py-6 text-sm">
      <p className="font-medium">Nothing chosen yet</p>
      <p className="mt-1 text-pretty text-faint">Pick apps or a stack. The plan builds up here as you go, with every command it will run on your machine</p>
      <ul className="-mx-3 mt-4">
        <EmptyAction onClick={onImport} keys={["I"]} title="Start from a machine you have" detail="Paste its package list, or an old install script" />
        <EmptyAction onClick={onPalette} keys={[modifier, "K"]} title="Build it from the keyboard" detail="Apps, stacks and distros in one search" />
      </ul>
      <div className="mt-4 border-t pt-5">
        <AddStepMenu onSelect={(type) => onEditStep({ type })} />
        <p className="mt-2 text-[13px] text-pretty text-faint">Services, your login shell, dotfiles or your own commands work without packages too</p>
      </div>
    </div>
  );
}

function EmptyAction({ onClick, keys, title, detail }: { onClick: () => void; keys: readonly string[]; title: string; detail: string }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="flex w-full items-center gap-4 rounded-md px-3 py-2.5 text-left transition-colors hover:bg-fill">
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{title}</span>
          <span className="block text-[13px] text-faint">{detail}</span>
        </span>
        <span aria-hidden className="flex gap-1">
          {keys.map((key) => (
            <Keycap key={key} keys={key} />
          ))}
        </span>
      </button>
    </li>
  );
}

function PanelFooter({ profile, plan, tab, onShare }: Pick<SetupPanelProps, "profile" | "plan" | "tab" | "onShare">) {
  const id: FileId = tab === "plan" ? "script" : tab;
  const file = { script: "script", json: "JSON", readme: "README" }[id];
  const dryRun = `sh ${scriptFilename(plan)} --dry-run`;
  return (
    <footer className="border-t px-5 py-4 max-[340px]:px-3">
      <div className="flex gap-2">
        <Button className="min-w-0 flex-1" onClick={() => downloadSetupFile(id, profile, plan)}>
          <Download className="max-sm:hidden" />
          {/* Little phones only have room for the first word. */}
          <span>
            Download<span className="max-[400px]:sr-only"> {file}</span>
          </span>
        </Button>
        <CopyButton variant="outline" label="Copy" value={() => setupFile(id, profile, plan).content} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">
              Export
              <ChevronUp />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className="w-72">
            <DropdownMenuItem onSelect={onShare}>
              <Link2 /> Share link
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => downloadRepository(profile)} className="items-start">
              <Archive className="mt-0.5" />
              <span>
                Repository for GitHub
                <span className="block text-[13px] text-faint">README, setup and script in a zip</span>
              </span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => downloadSetupFile("script", profile, plan)}>
              <ScrollText /> {scriptFilename(plan)}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => downloadSetupFile("json", profile, plan)}>
              <FileJson /> setup.json
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => downloadSetupFile("readme", profile, plan)}>
              <FileText /> README.md
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setup.clear()}>
              <Trash2 /> Clear setup
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {id === "script" ? (
        <p className="mt-3 flex items-center gap-2 text-[13px] text-faint">
          <span className="shrink-0">Preview it first:</span>
          <code className="min-w-0 truncate font-mono text-[11px] text-soft">{dryRun}</code>
          <CopyButton iconOnly variant="ghost" size="icon-sm" className="-my-1 ml-auto size-7" label="Copy the preview command" value={dryRun} />
        </p>
      ) : null}
    </footer>
  );
}

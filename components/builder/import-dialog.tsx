"use client";

import {
  applyImport,
  createPlan,
  defaultImportChoice,
  describeOverLimit,
  describeSameNames,
  diffProfiles,
  DISTROS,
  getApp,
  importOverLimit,
  importPackages,
  mergeProfiles,
  overLimit,
  readImport,
  resolveApp,
  retarget,
  sameSetup,
  SOURCE_PLACES,
  sourceTag,
  stepKey,
  type DistroId,
  type ImportChoice,
  type ImportedPackage,
  type ImportResult,
  type Profile,
  type ProfileChange,
  type ProfileIssue,
  type Step,
} from "@bootstack/core";
import { FolderOpen, ListOrdered } from "lucide-react";
import { useDeferredValue, useMemo, useRef, useState, type ReactNode } from "react";
import { AppIcon, DistroIcon } from "@/components/brand-icon";
import { Cell } from "@/components/cell";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { describeSetup, plural, setup } from "@/lib/setup-store";
import { cn } from "@/lib/utils";
import { ItemIcon, StepIcon } from "./part-icon";

const MAX_BYTES = 2 * 1024 * 1024;

/** What prints the list of chosen packages, per package manager. */
const COMMANDS: Record<DistroId, string> = {
  debian: "apt-mark showmanual; flatpak list --app; snap list",
  ubuntu: "apt-mark showmanual; flatpak list --app; snap list",
  arch: "pacman -Qe; flatpak list --app",
  fedora: "dnf repoquery --userinstalled; flatpak list --app",
  rhel: "dnf repoquery --userinstalled; flatpak list --app",
  opensuse: "zypper search -i -t package; flatpak list --app",
  alpine: "cat /etc/apk/world; flatpak list --app",
};

export function IssueList({ issues }: { issues: readonly ProfileIssue[] }) {
  return (
    <ul className="space-y-1 text-[13px] text-pretty text-danger">
      {issues.slice(0, 6).map((issue, index) => (
        <li key={index}>
          {issue.path ? <code className="font-mono text-[11px]">{issue.path}: </code> : null}
          {issue.message}
        </li>
      ))}
      {issues.length > 6 ? <li>and {issues.length - 6} more</li> : null}
    </ul>
  );
}

interface ImportDialogProps {
  profile: Profile;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Text of a file dropped on the page. */
  initial: string;
}

export function ImportDialog({ profile, open, onOpenChange, initial }: ImportDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Import or compare"
        description="Paste a package list, an old install script, a share link or a setup file. Nothing changes until you confirm"
        className="sm:w-[min(1080px,calc(100vw-48px))]"
      >
        <ImportBody key={initial} profile={profile} initial={initial} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ImportBody({ profile, initial, onDone }: { profile: Profile; initial: string; onDone: () => void }) {
  const [text, setText] = useState(initial);
  const [fileError, setFileError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const deferred = useDeferredValue(text);
  const [from, setFrom] = useState<DistroId>(profile.distro);
  const read = useMemo(() => readImport(deferred, profile.distro), [deferred, profile.distro]);

  const open = async (chosen: File | undefined) => {
    if (!chosen) return;
    if (chosen.size > MAX_BYTES) setFileError(`${chosen.name} is larger than 2 MB, so it is not a package list`);
    else {
      setFileError(null);
      setText(await chosen.text());
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="flex min-w-0 flex-col">
        <Textarea
          aria-label="Package list, script, link or setup"
          value={text}
          autoFocus
          spellCheck={false}
          autoCapitalize="off"
          placeholder={"git 2.55.0-1\nneovim 0.12.1-2\ndocker 1:29.3.0-1\n\nor\n\nsudo apt install -y git curl ripgrep"}
          onChange={(event) => setText(event.target.value)}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            const dropped = event.dataTransfer.files[0];
            if (!dropped) return;
            event.preventDefault();
            void open(dropped);
          }}
          className="h-44 resize-none font-mono text-[12px] leading-5 lg:h-72 sm:text-[12px]"
        />
        <div className="mt-2 flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => file.current?.click()}>
            <FolderOpen />
            Open a file
          </Button>
          {text ? (
            <Button variant="ghost" size="sm" onClick={() => setText("")}>
              Clear
            </Button>
          ) : null}
          <input
            ref={file}
            type="file"
            aria-label="Open a file"
            accept=".json,.txt,.sh,.list,application/json,text/plain,text/x-shellscript"
            className="sr-only"
            tabIndex={-1}
            onChange={(event) => {
              void open(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </div>
        {fileError ? (
          <p role="alert" className="mt-2 text-[13px] text-danger">
            {fileError}
          </p>
        ) : null}
        <div className="mt-6 border-t pt-4">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="import-from" className="text-[13px] font-medium">
              Run this on the old machine
            </label>
            <Select id="import-from" value={from} onChange={(event) => setFrom((Object.keys(DISTROS) as DistroId[]).find((id) => id === event.target.value) ?? from)} className="w-40">
              {Object.values(DISTROS).map((distro) => (
                <option key={distro.id} value={distro.id}>
                  {distro.shortName}
                </option>
              ))}
            </Select>
          </div>
          <div className="mt-2 flex items-start gap-1 rounded-md bg-fill py-1.5 pr-1.5 pl-3">
            <code className="my-1.5 min-w-0 flex-1 font-mono text-[11px] leading-[18px] break-words text-soft">{COMMANDS[from]}</code>
            <CopyButton iconOnly variant="ghost" size="icon-sm" label="Copy the command" value={COMMANDS[from]} />
          </div>
        </div>
      </div>
      <div className="min-w-0 lg:min-h-[420px]" aria-live="polite" aria-busy={deferred !== text}>
        {read.kind === "nothing" ? (
          <Empty hasText={deferred.trim() !== ""} onlySteps={read.script !== undefined} />
        ) : read.kind === "setup" ? (
          read.result.ok ? (
            <SetupComparison current={profile} incoming={read.result.profile} warnings={read.result.warnings} onDone={onDone} />
          ) : (
            <div>
              <h3 className="mb-2 text-sm font-semibold">This setup cannot be opened</h3>
              <IssueList issues={read.result.errors} />
            </div>
          )
        ) : (
          <PackagePreview key={deferred} profile={profile} lists={read.lists} unknown={read.unknown} steps={read.script?.steps ?? []} onDone={onDone} />
        )}
      </div>
    </div>
  );
}

/** A script of BootStack has its steps only as the commands they became. */
const STEPS_LEFT_OUT = "A script only has the commands they became. To keep them, open the setup it was made from";

function Empty({ hasText, onlySteps }: { hasText: boolean; onlySteps: boolean }) {
  return (
    <div className="flex h-full flex-col justify-center gap-3 rounded-md border border-dashed border-edge/60 p-6 text-sm">
      <p className="font-medium">{onlySteps ? "This script has no packages, only steps" : hasText ? "No package names in there" : "The preview shows up here"}</p>
      <p className="text-pretty text-faint">
        {onlySteps
          ? STEPS_LEFT_OUT
          : hasText
            ? "It reads the output of pacman, apt, dnf, zypper, apk, flatpak and snap, install commands in a script, BootStack files and links"
            : "Each package is matched with the catalog, translated to your distro, and marked as new, already in your setup, not checked or not available"}
      </p>
    </div>
  );
}

// ---- Package lists

interface PackagePreviewProps {
  profile: Profile;
  lists: ImportResult["lists"];
  unknown: readonly string[];
  /** Titles of the steps in a script that BootStack wrote. */
  steps: readonly string[];
  onDone: () => void;
}

interface Part {
  key: string;
  name: string;
}

/** What the distro has no way to install. One reason often holds for many. */
function refusedByReason(result: ImportResult, { distro, preferences }: Profile): ReadonlyMap<string, readonly Part[]> {
  const refused = new Map<string, Part[]>();
  const refuse = (why: string, part: Part) => refused.set(why, [...(refused.get(why) ?? []), part]);
  for (const app of result.apps) if (!app.becomes && !app.present) refuse(resolveApp(app.selection, distro, preferences).reason.text, { key: `app:${app.id}`, name: app.name });
  for (const { key, custom, problem, present } of result.packages) if (problem && !present) refuse(problem, { key, name: custom.name });
  return refused;
}

function PackagePreview({ profile, lists, unknown, steps, onDone }: PackagePreviewProps) {
  const result = useMemo(() => importPackages(lists, unknown, profile), [lists, unknown, profile]);
  const [choice, setChoice] = useState<ImportChoice>(() => defaultImportChoice(result));
  const next = applyImport(profile, result, choice);
  const { distro } = profile;
  const replace = choice.mode === "replace";

  const newApps = result.apps.filter((app) => app.becomes && !app.present);
  const known = [...result.apps.filter((app) => app.present), ...result.packages.filter((entry) => entry.present)];
  const customs = result.packages.filter((entry) => !entry.present && !entry.problem);
  const named = customs.filter((entry) => !entry.from);
  const unchecked = customs.filter((entry) => entry.from);
  const refused = refusedByReason(result, profile);
  const toggle = (list: "apps" | "packages", keys: readonly string[]) => {
    const current = new Set(choice[list]);
    const all = keys.every((key) => current.has(key));
    for (const key of keys) if (all) current.delete(key);
      else current.add(key);
    setChoice({ ...choice, [list]: [...current] });
  };
  const beyond = importOverLimit(next, result, choice).length;
  const total = createPlan(next).items.length;
  const before = createPlan(profile).items.length;

  return (
    <div className="flex h-full flex-col">
      <p className="text-sm text-pretty">
        Read {countByFormat(lists)}
        {unchecked.length > 0 ? `. ${unchecked.length} ${unchecked.length === 1 ? "is" : "are"} not checked on ${DISTROS[distro].shortName}: choose below what to add` : null}
      </p>
      <div className="scrollbar-thin relative mt-3 min-h-0 flex-1 space-y-5 lg:max-h-[46dvh] lg:overflow-y-auto lg:pr-2">
        <Group title="In the catalog" count={newApps.length} selected={newApps.filter((app) => choice.apps.includes(app.id)).length} onToggleAll={() => toggle("apps", newApps.map((app) => app.id))}>
          {newApps.map((app) => (
            <Pick key={app.id} checked={choice.apps.includes(app.id)} onChange={() => toggle("apps", [app.id])} source={app.becomes?.source ?? null} name={app.name} icon={<AppIcon id={app.id} name={app.name} />}>
              <Translation from={app.packages.join(" ")} to={app.becomes?.source === "script" ? SOURCE_PLACES.script : (app.becomes?.packages.join(" ") ?? "")} />
              <span className="w-14 shrink-0 text-right font-mono text-[11px] text-src-text">{app.becomes ? sourceTag(app.becomes.source, distro) : ""}</span>
            </Pick>
          ))}
        </Group>
        <PackageGroup title="Kept by name" detail="Packages without an app of their own in the catalog, added as they are" packages={named} chosen={choice.packages} distro={distro} onToggle={(keys) => toggle("packages", keys)} />
        <PackageGroup
          title={`Not in the catalog, not checked on ${DISTROS[distro].shortName}`}
          detail={describeSameNames(unchecked.flatMap((entry) => entry.from ?? []), distro)}
          packages={unchecked}
          chosen={choice.packages}
          distro={distro}
          onToggle={(keys) => toggle("packages", keys)}
        />
        <Names title="Already in your setup" count={known.length}>
          <Parts parts={known.map((entry) => ("name" in entry ? { key: `app:${entry.id}`, name: entry.name } : { key: entry.key, name: entry.custom.name }))} />
        </Names>
        <Group title="Cannot come along" count={[...refused.values()].flat().length}>
          {[...refused].map(([why, parts]) => (
            <li key={why} className="py-1.5">
              <p className="text-[13px] text-pretty text-faint">{why}</p>
              <Parts parts={parts} />
            </li>
          ))}
        </Group>
        <Group title="Steps, left out" count={steps.length} detail={STEPS_LEFT_OUT}>
          {steps.map((title, index) => (
            <li key={index} className="py-1 text-sm break-words">
              {title}
            </li>
          ))}
        </Group>
        <Names title="Only in your setup" count={result.absent.length} detail={replace ? "These go away" : "The other machine does not have them"}>
          <Parts parts={result.absent} />
        </Names>
        <Names title="System packages, left out" count={result.system.length}>
          <Verbatim lines={result.system} />
        </Names>
        <Names title="Lines it could not read" count={result.unknown.length}>
          <Verbatim lines={result.unknown} />
        </Names>
      </div>
      <OverLimit count={beyond} />
      <Footer
        mode={choice.mode}
        onMode={(mode) => setChoice({ ...choice, mode })}
        summary={`${plural(before, "item")} now, ${total} after`}
        disabled={sameSetup(next, profile)}
        label={replace ? "Replace my setup" : `Add ${plural(total - before, "item")}`}
        onConfirm={() => {
          setup.replace(next, replace ? "Setup replaced" : `Added ${plural(total - before, "item")}`);
          onDone();
        }}
      />
    </div>
  );
}

interface PackageGroupProps {
  title: string;
  detail: string;
  packages: readonly ImportedPackage[];
  chosen: readonly string[];
  distro: DistroId;
  onToggle: (keys: readonly string[]) => void;
}

function PackageGroup({ title, detail, packages, chosen, distro, onToggle }: PackageGroupProps) {
  return (
    <Group title={title} count={packages.length} detail={detail} selected={packages.filter((entry) => chosen.includes(entry.key)).length} onToggleAll={() => onToggle(packages.map((entry) => entry.key))}>
      {packages.map(({ key, custom, partOf }) => {
        const source = custom.manager === "flatpak" || custom.manager === "snap" || custom.manager === "aur" ? custom.manager : "native";
        const app = partOf ? getApp(partOf) : undefined;
        return (
          <Pick key={key} mono checked={chosen.includes(key)} onChange={() => onToggle([key])} source={source} name={custom.name}>
            {app ? <span className="min-w-0 truncate text-[13px] text-faint">part of {app.name}</span> : null}
            <span className="ml-auto shrink-0 font-mono text-[11px] text-src-text">{sourceTag(source, distro)}</span>
          </Pick>
        );
      })}
    </Group>
  );
}

/** The list above it may have more ticked than a setup can hold. */
function OverLimit({ count }: { count: number }) {
  return count > 0 ? <p className="mt-3 text-[13px] text-pretty text-danger">{describeOverLimit(count)}</p> : null;
}

/** One script can hold several package managers: they are counted together. */
function countByFormat(lists: ImportResult["lists"]): string {
  const counts = new Map<string, number>();
  for (const list of lists) counts.set(list.format, (counts.get(list.format) ?? 0) + list.packages.length);
  return [...counts].map(([format, count]) => `${plural(count, "package")} from ${format}`).join(", ");
}

function Translation({ from, to }: { from: string; to: string }) {
  return (
    <span className="ml-auto min-w-0 truncate text-right font-mono text-[11px] text-faint">
      {from === to ? to : `${from} → ${to}`}
    </span>
  );
}

interface GroupProps {
  title: string;
  count: number;
  detail?: string;
  selected?: number;
  onToggleAll?: () => void;
  children: ReactNode;
}

function Group({ title, count, detail, selected, onToggleAll, children }: GroupProps) {
  if (count === 0) return null;
  return (
    <section aria-label={title}>
      <div className="flex items-baseline gap-2 border-b pb-1.5">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="shrink-0 font-mono text-[11px] text-faint">{selected === undefined || selected === count ? count : `${selected} of ${count}`}</span>
        {onToggleAll ? (
          <button type="button" onClick={onToggleAll} className="ml-auto shrink-0 text-[13px] text-soft hover:text-ink">
            {selected === count ? "Choose none" : "Choose all"}
          </button>
        ) : null}
      </div>
      {detail ? <p className="mt-1.5 text-[13px] text-faint">{detail}</p> : null}
      <ul className="mt-1">{children}</ul>
    </section>
  );
}

interface PickProps {
  checked: boolean;
  onChange: () => void;
  source: Parameters<typeof Cell>[0]["source"];
  name: string;
  icon?: ReactNode;
  mono?: boolean;
  children: ReactNode;
}

function Pick({ checked, onChange, source, name, icon, mono = false, children }: PickProps) {
  return (
    <li data-source={source ?? "none"}>
      <label className="flex h-9 items-center gap-3 rounded-[4px] pr-1 pl-0.5 text-sm hover:bg-fill has-focus-visible:outline-2 has-focus-visible:outline-ink">
        <input type="checkbox" className="sr-only" checked={checked} onChange={onChange} />
        <Cell source={source} on={checked} className="size-3.5" />
        {icon}
        <span className={cn("shrink-0", mono && "font-mono text-[12px]", !checked && "text-faint")}>{name}</span>
        {children}
      </label>
    </li>
  );
}

/** Groups that need no decision, folded. */
function Names({ title, count, detail, children }: { title: string; count: number; detail?: string; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <details className="group/names border-b pb-3">
      <summary className="flex cursor-pointer list-none items-baseline gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        {title}
        <span className="font-mono text-[11px] font-normal text-faint">{count}</span>
        <span className="ml-auto text-[13px] font-normal text-soft group-open/names:hidden">Show</span>
        <span className="ml-auto hidden text-[13px] font-normal text-soft group-open/names:inline">Hide</span>
      </summary>
      {detail ? <p className="mt-1.5 text-[13px] text-faint">{detail}</p> : null}
      {children}
    </details>
  );
}

function Parts({ parts }: { parts: readonly Part[] }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-[13px] text-soft">
      {parts.map((part) => (
        <li key={part.key} className="flex min-w-0 items-center gap-1.5">
          <ItemIcon item={part} />
          <span className="min-w-0 break-words">{part.name}</span>
        </li>
      ))}
    </ul>
  );
}

function Verbatim({ lines }: { lines: readonly string[] }) {
  return <p className="mt-1.5 font-mono text-[11px] leading-5 break-words text-soft">{lines.join("  ")}</p>;
}

interface FooterProps {
  mode: "merge" | "replace";
  onMode: (mode: "merge" | "replace") => void;
  summary: string;
  label: string;
  disabled: boolean;
  onConfirm: () => void;
}

function Footer({ mode, onMode, summary, label, disabled, onConfirm }: FooterProps) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3 border-t pt-4">
      <fieldset className="flex rounded-md border border-edge/60 p-0.5">
        <legend className="sr-only">What to do with the current setup</legend>
        {(["merge", "replace"] as const).map((value) => (
          <label key={value} className="flex h-7 items-center rounded-[4px] px-2.5 text-[13px] font-medium text-soft has-checked:bg-fill-strong has-checked:text-ink has-focus-visible:outline-2 has-focus-visible:outline-ink">
            <input type="radio" name="import-mode" className="sr-only" checked={mode === value} onChange={() => onMode(value)} />
            {value === "merge" ? "Add to my setup" : "Replace it"}
          </label>
        ))}
      </fieldset>
      <p className="text-[13px] text-faint">{summary}</p>
      <Button className="ml-auto" disabled={disabled} onClick={onConfirm}>
        {disabled ? "Nothing to change" : label}
      </Button>
    </div>
  );
}

// ---- Another setup

function ChangeIcon({ change, step, distro }: { change: ProfileChange; step: Step | undefined; distro: DistroId }) {
  if (step) return <StepIcon step={step} />;
  if (change.key === "distro") return <DistroIcon id={distro} />;
  if (change.key === "preferences" || change.key === "aur-helper") return <ListOrdered aria-hidden className="size-4 shrink-0 stroke-[1.75] text-faint" />;
  return <ItemIcon item={change} />;
}

const CHANGE = { added: "Only in the other", removed: "Only in yours", changed: "Different" } as const;
type ChangeGroup = readonly [title: string, entries: readonly ProfileChange[]];

/** Adding keeps every choice you made, so what stays different is told apart from what the other setup decides. */
function groupChanges(changes: readonly ProfileChange[], taken: ReadonlySet<string> | null): readonly ChangeGroup[] {
  const of = (kind: ProfileChange["change"]) => changes.filter(({ change }) => change === kind);
  const different = of("changed");
  return [
    [CHANGE.added, of("added")],
    [CHANGE.removed, of("removed")],
    ...(taken
      ? ([["Different, the other decides", different.filter(({ key }) => taken.has(key))], ["Different, yours stays", different.filter(({ key }) => !taken.has(key))]] satisfies ChangeGroup[])
      : ([[CHANGE.changed, different]] satisfies ChangeGroup[])),
  ];
}

function SetupComparison({ current, incoming, warnings, onDone }: { current: Profile; incoming: Profile; warnings: readonly ProfileIssue[]; onDone: () => void }) {
  const [mode, setMode] = useState<"merge" | "replace">("replace");
  const changes = useMemo(() => diffProfiles(current, incoming), [current, incoming]);
  const merged = mergeProfiles(current, incoming);
  const next = mode === "merge" ? merged : incoming;
  const groups = groupChanges(changes, mode === "merge" ? new Set(diffProfiles(current, merged).map(({ key }) => key)) : null);
  const steps = new Map([...current.steps, ...incoming.steps].map((step) => [stepKey(step), step]));
  return (
    <div className="flex h-full flex-col">
      <h3 className="text-sm font-semibold">{incoming.name}</h3>
      <p className="mt-0.5 text-[13px] text-faint">{describeSetup(incoming)}</p>
      {warnings.length > 0 ? (
        <ul className="mt-2 space-y-1 text-[13px] text-pretty text-soft">
          {warnings.map((issue) => (
            <li key={issue.path}>{issue.message}</li>
          ))}
        </ul>
      ) : null}
      <div className="scrollbar-thin relative mt-4 min-h-0 flex-1 space-y-5 lg:max-h-[46dvh] lg:overflow-y-auto lg:pr-2">
        {changes.length === 0 ? <p className="text-sm text-faint">Both setups are the same</p> : null}
        {groups.map(([title, entries]) => (
          <Group key={title} title={title} count={entries.length}>
            {entries.map((entry) => (
              <li key={entry.key} className="flex items-center gap-3 py-1 text-sm">
                <ChangeIcon change={entry} step={steps.get(entry.key)} distro={incoming.distro} />
                <span className="min-w-0 break-words">{entry.name}</span>
                <span className="ml-auto max-w-3/5 min-w-0 text-right text-[13px] break-words text-faint">{entry.detail}</span>
              </li>
            ))}
          </Group>
        ))}
      </div>
      <OverLimit count={mode === "merge" ? overLimit(merged, incoming.custom).length : 0} />
      <Footer
        mode={mode}
        onMode={setMode}
        summary={`${DISTROS[next.distro].name}, ${plural(createPlan(next).items.length, "item")} after`}
        disabled={sameSetup(next, current)}
        label={mode === "merge" ? "Add to my setup" : "Open this setup"}
        onConfirm={() => {
          setup.replace(mode === "merge" ? retarget(merged, current.distro) : incoming, mode === "merge" ? `Added ${incoming.name}` : `Opened "${incoming.name}"`);
          onDone();
        }}
      />
    </div>
  );
}

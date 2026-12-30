"use client";

import { DISTROS, packageText, type DistroId, type Insight, type Plan, type PlanItem, type PlanStage, type SourceType, type StageTask, type StepType } from "@bootstack/core";
import { Pencil, X } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { Cell } from "@/components/cell";
import { Button } from "@/components/ui/button";
import { setup } from "@/lib/setup-store";
import { cn } from "@/lib/utils";
import { CommandBlock } from "./command-block";
import { Insights } from "./insights";
import { ItemIcon, StepIcon } from "./part-icon";
import { SourceMenu } from "./source-menu";
import { AddStepMenu } from "./step-dialog";

interface PlanViewProps {
  plan: Plan;
  insights: readonly Insight[];
  /** How much advice was waved away. */
  hidden: number;
  onEditStep: (step: { type: StepType; key?: string }) => void;
}

/** The setup in the order it will run: every stage, every package, every command. */
export function PlanView({ plan, insights, hidden, onEditStep }: PlanViewProps) {
  const items = new Map(plan.items.map((item) => [item.key, item]));
  const unavailable = plan.items.filter((item) => !item.resolution);
  const stages = plan.stages.filter((stage) => stage.id !== "setup");
  const finish = plan.stages.find((stage) => stage.id === "setup");
  // Lines that show up later stand out for a moment; the ones that were there from the start do not.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div>
      <Insights insights={insights} hidden={hidden} />
      <ol>
        {stages.map((stage, index) => (
          <Stage key={stage.id} stage={stage} number={index + 1} plan={plan} items={items} settled={settled} />
        ))}
        <li className="border-b px-5 py-4">
          <StageTitle number={stages.length + 1} title="Finish the setup" count={finish?.tasks.length ?? 0} source="setup" />
          {plan.steps.length === 0 ? (
            <p className="mt-2 pl-7 text-[13px] text-pretty text-faint">Services, groups, your login shell, dotfiles or your own commands, after the packages are in</p>
          ) : (
            <ul className="mt-3 space-y-4 pl-7">
              {plan.steps.map((step) => {
                const task = finish?.tasks.find((entry) => entry.id === step.key);
                return (
                  <li key={step.key}>
                    <div className="flex items-start gap-1">
                      <StepIcon step={step.step} className="mt-0.5 mr-1" />
                      <p className="min-w-0 flex-1 text-sm font-medium break-words">{step.title}</p>
                      <Button variant="ghost" size="icon-sm" className="-my-1.5" aria-label={`Edit: ${step.title}`} onClick={() => onEditStep({ type: step.step.type, key: step.key })}>
                        <Pencil />
                      </Button>
                      <Button variant="ghost" size="icon-sm" className="-my-1.5 -mr-2" aria-label={`Remove: ${step.title}`} onClick={() => setup.removeStep(step.key)}>
                        <X />
                      </Button>
                    </div>
                    {step.reason ? <p className="mt-0.5 text-[13px] text-danger">{step.reason}</p> : null}
                    {step.notices.map((notice) => (
                      <p key={notice} className="mt-0.5 text-[13px] text-pretty text-faint">
                        {notice}
                      </p>
                    ))}
                    {task ? <TaskCommands task={task} className="mt-2" /> : null}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mt-3 pl-7">
            <AddStepMenu onSelect={(type) => onEditStep({ type })} />
          </div>
        </li>
      </ol>
      {unavailable.length > 0 ? (
        <section aria-labelledby="unavailable-title" className="px-5 py-4">
          <h3 id="unavailable-title" className="text-sm font-semibold">
            Not on {DISTROS[plan.distro].name}
          </h3>
          <ul className="mt-2 space-y-2">
            {unavailable.map((item) => (
              <li key={item.key} className="flex items-start gap-3 text-sm">
                <ItemIcon item={item} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  {item.name}
                  <span className="block text-[13px] text-pretty text-faint">{item.reason.text}</span>
                </span>
                <RemoveItem item={item} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function StageTitle({ number, title, count, source }: { number: number; title: string; count: number; source: SourceType | "setup" | null }) {
  return (
    <h3 className="flex items-center gap-3 text-sm font-semibold">
      <span className="w-4 font-mono text-[11px] font-normal text-faint">{number}</span>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="truncate">{title}</span>
        {source ? (
          <span aria-hidden className="flex gap-px">
            {Array.from({ length: Math.min(count, 12) }, (_, index) => (
              <Cell key={index} source={source} className="size-1.5 rounded-none" />
            ))}
          </span>
        ) : null}
      </span>
      <span className="font-mono text-[11px] font-normal text-faint">{count > 0 ? count : ""}</span>
    </h3>
  );
}

interface StageProps {
  stage: PlanStage;
  number: number;
  plan: Plan;
  items: ReadonlyMap<string, PlanItem>;
  settled: boolean;
}

function Stage({ stage, number, plan, items, settled }: StageProps) {
  const isSource = stage.id !== "machine" && stage.id !== "repositories" && stage.id !== "setup";
  const source = isSource ? (stage.id as SourceType) : null;
  const packages = source ? plan.items.filter((item) => item.resolution?.source === source) : [];
  // The commands that install the listed packages read as one block; preparation keeps its titles.
  const own = (task: StageTask) => isSource && (task.id === stage.id || task.id.startsWith(`${stage.id}:`));
  const why = (task: StageTask) =>
    [
      isSource || task.items.length === 0 ? "" : `For ${task.items.map((key) => items.get(key)?.name ?? "your dotfiles").join(", ")}`,
      task.condition ?? "",
    ]
      .filter(Boolean)
      .join(". ");
  const install = stage.tasks.filter(own);
  const prepare = stage.tasks.filter((task) => !own(task) && task.id !== "check");
  return (
    <li data-source={source ?? "none"} className="border-b px-5 py-4">
      <StageTitle number={number} title={stage.title} count={packages.length} source={source} />
      <div className="mt-2 space-y-3 pl-7">
        {stage.id === "machine" ? <p className="text-[13px] text-pretty text-faint">Stops before touching anything if the distro, root access or the network is not right</p> : null}
        {prepare.map((task) => (
          <div key={task.id}>
            <p className="text-[13px] font-medium text-soft">{task.title}</p>
            {why(task) ? <p className="text-[13px] text-pretty text-faint">{why(task)}</p> : null}
            <TaskCommands task={task} className="mt-1.5" />
          </div>
        ))}
        {packages.length > 0 ? (
          <ul className="-mr-1">
            {packages.map((item) => (
              <PackageLine key={item.key} item={item} distro={plan.distro} fresh={settled} />
            ))}
          </ul>
        ) : null}
        {install.length > 0 ? <CommandBlock actions={install.flatMap((task) => task.actions)} label={`the commands of ${stage.title}`} /> : null}
      </div>
    </li>
  );
}

const PackageLine = memo(function PackageLine({ item, distro, fresh }: { item: PlanItem; distro: DistroId; fresh: boolean }) {
  const [animate] = useState(fresh);
  const names = item.resolution ? packageText(item.resolution) : "";
  return (
    <li
      data-source={item.resolution?.source ?? "none"}
      className={cn(
        "group/item -mx-2 grid min-h-8 grid-cols-[auto_minmax(0,5fr)_minmax(0,6fr)_auto_auto] items-center gap-x-2 rounded-[4px] px-2 hover:bg-fill",
        animate && "animate-landed",
      )}
    >
      <ItemIcon item={item} />
      <span className="truncate text-sm">{item.name}</span>
      <span className="truncate font-mono text-[11px] text-faint" title={names}>
        {names.toLowerCase() === item.name.toLowerCase() ? "" : names}
      </span>
      <SourceMenu item={item} distro={distro} />
      <RemoveItem item={item} />
    </li>
  );
});

function TaskCommands({ task, className }: { task: StageTask; className?: string }) {
  if (task.actions.length === 0) return null;
  return (
    <div className={className}>
      <CommandBlock actions={task.actions} label={`the commands of ${task.title}`} />
    </div>
  );
}

function RemoveItem({ item }: { item: PlanItem }) {
  return (
    <button
      type="button"
      aria-label={`Remove ${item.name}`}
      onClick={() => {
        if (item.kind === "app") setup.removeApp(item.id);
        else setup.removeCustomByKey(item.key);
      }}
      className="-mr-1 flex size-6 shrink-0 items-center justify-center rounded-[4px] text-faint opacity-0 transition-opacity group-hover/item:opacity-100 hover:bg-fill-strong hover:text-ink focus-visible:opacity-100 pointer-coarse:opacity-100"
    >
      <X aria-hidden className="size-3.5 stroke-[1.75]" />
    </button>
  );
}

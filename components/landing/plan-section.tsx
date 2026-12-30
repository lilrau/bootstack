import { countItems, packageText, sourceTag, type Plan, type PlanStage } from "@bootstack/core";
import { AppIcon } from "@/components/brand-icon";
import { Section } from "./section";

const FACTS = [
  ["Asks first", "Shows its plan and waits for you. With --dry-run it only prints every command"],
  ["Skips finished work", "Run it again after a lost connection: what is already installed is not installed again"],
  ["Survives a bad package", "If a group fails, it retries one package at a time and names the one that did not install"],
  ["Leaves a record", "A log of the run and a summary of what was installed, skipped and failed"],
] as const;

/** A flag never breaks at its hyphens. */
const text = (value: string) => value.replace("--dry-run", "‑‑dry‑run");

/** A real plan, as the builder shows it. */
export function PlanSection({ plan }: { plan: Plan }) {
  return (
    <Section
      id="plan"
      title="A plan you can read, then a script you can trust"
      lead="Each stage says what it does and why. Change where an app comes from and the commands change with it. The result is plain POSIX shell, and every variant passes ShellCheck with no rule disabled."
      aside={
        <figure className="min-w-0 rounded-xl border bg-panel">
          <figcaption className="flex flex-wrap justify-between gap-x-6 border-b px-5 py-4 text-sm">
            <span className="font-medium">A gaming and dev machine</span>
            <span className="text-faint">{countItems(plan.items)} and {plan.steps.length} steps for Fedora</span>
          </figcaption>
          <ol>
            {plan.stages.map((stage, index) => (
              <Stage key={stage.id} stage={stage} index={index + 1} plan={plan} />
            ))}
          </ol>
        </figure>
      }
    >
      <dl className="mt-10 border-t">
        {FACTS.map(([title, detail]) => (
          <div key={title} className="grid gap-x-6 gap-y-1 border-b py-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <dt className="text-sm font-medium">{title}</dt>
            <dd className="text-sm leading-6 text-pretty text-soft">{text(detail)}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function Stage({ stage, index, plan }: { stage: PlanStage; index: number; plan: Plan }) {
  const items = plan.items.filter((item) => item.resolution?.source === stage.id);
  const commands = stage.tasks.flatMap((task) => task.actions.flatMap((action) => (action.type === "run" ? [action.command] : [`write ${action.path}`])));
  return (
    <li className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-3 border-b px-5 py-4 last:border-b-0">
      <span aria-hidden className="font-mono text-[11px] leading-6 text-faint">
        {index}
      </span>
      <div className="min-w-0">
        <h3 className="flex items-center gap-2.5 text-sm leading-6 font-medium">
          {stage.title}
          <span aria-hidden data-source={stage.id} className="flex gap-0.5">
            {items.map((item) => (
              <span key={item.key} className="size-2 bg-src" />
            ))}
          </span>
        </h3>
        {items.length > 0 ? (
          <ul data-source={stage.id} className="mt-1 flex flex-wrap gap-x-4 text-[13px] leading-6 text-soft">
            {items.map((item) => (
              <li key={item.key} className="flex items-center gap-1.5">
                <AppIcon id={item.id} name={item.name} className="size-4" />
                {item.name} <span className="font-mono text-[11px] text-src-text">{item.resolution ? (stage.id === "script" ? packageText(item.resolution) : sourceTag(item.resolution.source, plan.distro)) : ""}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {commands.length > 0 ? (
          <ul className="mt-2 rounded-md bg-fill px-3 py-2 font-mono text-[11px] leading-[18px] text-soft">
            {commands.slice(0, 3).map((command) => (
              <li key={command} className="truncate">
                <span aria-hidden className="text-faint select-none">
                  ${" "}
                </span>
                {command}
              </li>
            ))}
            {commands.length > 3 ? <li className="text-faint">and {commands.length - 3} more</li> : null}
          </ul>
        ) : (
          <p className="text-[13px] leading-6 text-faint">Stops before touching anything if the distro, root access or the network is not right</p>
        )}
      </div>
    </li>
  );
}

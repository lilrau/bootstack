import { getStack, noteFor, packageText, sourceName, sourcesFor, STACKS, type AppDefinition, type DistroId, type PlanItem, type SourceType } from "@bootstack/core";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { Cell } from "@/components/cell";
import { setup } from "@/lib/setup-store";

interface AppDetailsProps {
  app: AppDefinition;
  item: PlanItem;
  distro: DistroId;
  selected: boolean;
}

/** Everything known about an app, and the place to choose where it comes from. */
export function AppDetails({ app, item, distro, selected }: AppDetailsProps) {
  const sources = sourcesFor(app, distro);
  const pinned = item.reason.code === "override" ? item.resolution?.source : undefined;
  const note = noteFor(app, distro, item.resolution?.source);
  const stacks = item.stacks ? item.stacks.map((id) => getStack(id)?.name ?? id) : STACKS.filter((stack) => stack.apps.includes(app.id)).map((stack) => stack.name);
  const option = (value: SourceType | null, label: string, detail: ReactNode, caveat?: string) => (
    <label key={value ?? "automatic"} className="flex items-start gap-3 rounded-md px-3 py-2 transition-colors hover:bg-fill has-checked:bg-fill has-focus-visible:outline-2 has-focus-visible:outline-ink">
      <input
        type="radio"
        className="sr-only"
        name={`source-${app.id}`}
        checked={(pinned ?? null) === value}
        onChange={() => setup.setSource(app.id, value)}
      />
      <span aria-hidden className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-edge">
        {(pinned ?? null) === value ? <span className="size-2 rounded-full bg-ink" /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
          <span className="flex items-center gap-2 font-medium">
            {value ? <Cell source={value} /> : null}
            {label}
          </span>
          {detail}
        </span>
        {caveat ? <span className="mt-0.5 block text-[13px] text-pretty text-faint">{caveat}</span> : null}
      </span>
    </label>
  );
  return (
    <div className="px-4 pt-1 pb-4 text-sm sm:pl-[52px] lg:pr-5">
      <p className="text-pretty text-soft sm:hidden">{app.description}</p>
      <fieldset className="mt-1 -ml-3">
        <legend className="sr-only">Where {app.name} comes from</legend>
        {option(null, "Automatic", <span className="text-[13px] text-faint">{pinned ? "follows your source order" : item.reason.text}</span>)}
        {sources.map((source) =>
          option(
            source.type,
            sourceName(source.type, distro),
            <code className="min-w-0 font-mono text-[11px] break-all text-soft">{packageText(source, { fullAddress: true })}</code>,
            source.caveat,
          ),
        )}
      </fieldset>
      {sources.length === 0 ? <p className="mt-2 text-faint">{item.reason.text}</p> : null}
      {selected && item.notices.length > 0 ? (
        <ul className="mt-2 space-y-1 text-[13px] text-pretty text-soft">
          {item.notices.map((notice) => (
            <li key={notice}>{notice}</li>
          ))}
        </ul>
      ) : null}
      {note ? <p className="mt-2 text-[13px] text-pretty text-soft">{note}</p> : null}
      <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-faint">
        <a href={app.homepage} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-soft underline decoration-edge underline-offset-4 hover:text-ink">
          {new URL(app.homepage).hostname.replace(/^www\./, "")}
          <ArrowUpRight aria-hidden className="size-3.5" />
        </a>
        {stacks.length > 0 ? <span>In {stacks.join(", ")}</span> : null}
      </p>
    </div>
  );
}

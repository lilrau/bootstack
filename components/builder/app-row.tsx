"use client";

import { packageText, sourceTag, type AppDefinition, type PlanItem } from "@bootstack/core";
import { Check, ChevronDown } from "lucide-react";
import { memo } from "react";
import { AppIcon } from "@/components/brand-icon";
import { setup } from "@/lib/setup-store";
import { cn } from "@/lib/utils";
import { AppDetails } from "./app-details";

interface AppRowProps {
  app: AppDefinition;
  /** The plan's own entry when the app is in the setup, the automatic choice otherwise. */
  item: PlanItem;
  distro: Parameters<typeof sourceTag>[1];
  selected: boolean;
  expanded: boolean;
  /** Only one row takes part in the tab order; arrow keys reach the others. */
  tabbable: boolean;
  onFocus: (id: string) => void;
  onToggleDetails: (id: string) => void;
}

export const checkboxId = (app: string) => `pick-${app}`;

export const AppRow = memo(function AppRow({ app, item, distro, selected, expanded, tabbable, onFocus, onToggleDetails }: AppRowProps) {
  const { resolution } = item;
  const tag = resolution ? sourceTag(resolution.source, distro) : "unavailable";
  return (
    <li data-source={resolution?.source ?? "none"} className={cn("scroll-mt-[152px] scroll-mb-20 border-b lg:scroll-mt-24 lg:scroll-mb-0 short:scroll-mt-16 short:scroll-mb-14", expanded && "bg-fill")}>
      <div className="group/row flex items-center transition-colors hover:bg-fill has-[input:focus-visible]:bg-fill has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-2 has-[input:focus-visible]:outline-ink">
        <label className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-4 sm:h-10 sm:py-0 lg:pl-5">
          <input
            id={checkboxId(app.id)}
            type="checkbox"
            className="sr-only"
            checked={selected}
            tabIndex={tabbable ? 0 : -1}
            aria-describedby={`${checkboxId(app.id)}-from`}
            onFocus={() => onFocus(app.id)}
            onChange={() => setup.toggleApp(app.id)}
          />
          <span data-on={(selected && resolution !== null) || undefined} className="cell size-4 transition-shadow group-hover/row:shadow-[inset_0_0_0_1.5px_var(--src)]">
            <Check aria-hidden className={cn("absolute inset-0 size-4 stroke-3 p-0.5 text-panel transition-opacity", selected && resolution ? "opacity-100" : "opacity-0")} />
          </span>
          <AppIcon id={app.id} name={app.name} className="size-[18px]" />
          <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:gap-3">
            <span className="truncate text-sm font-semibold sm:shrink-0">{app.name}</span>
            <span className="truncate text-[13px] text-faint">{app.description}</span>
          </span>
        </label>
        <button
          type="button"
          tabIndex={tabbable ? 0 : -1}
          aria-expanded={expanded}
          onClick={() => onToggleDetails(app.id)}
          className="flex shrink-0 items-center gap-3 self-stretch pr-3 pl-3 text-right focus-visible:-outline-offset-2 lg:pr-4"
        >
          <span className="sr-only">Details and sources of {app.name}</span>
          <span id={`${checkboxId(app.id)}-from`} className="contents">
            <span className="hidden max-w-44 truncate font-mono text-[11px] text-soft xl:block">{resolution ? packageText(resolution) : ""}</span>
            <span className="min-w-16 font-mono text-[11px] text-src-text">{tag}</span>
          </span>
          <ChevronDown aria-hidden className={cn("size-4 stroke-[1.75] text-faint transition-transform", expanded && "rotate-180")} />
        </button>
      </div>
      {expanded ? <AppDetails app={app} item={item} distro={distro} selected={selected} /> : null}
    </li>
  );
});

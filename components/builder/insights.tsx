import type { Fix, Insight } from "@bootstack/core";
import { ChevronDown, CircleDot, Eye, TriangleAlert, Wrench, X } from "lucide-react";
import { useState } from "react";
import { AppIcon } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import { setup } from "@/lib/setup-store";
import { cn } from "@/lib/utils";

const KIND = {
  conflict: { icon: TriangleAlert, label: "Conflict" },
  improve: { icon: Wrench, label: "Better choice" },
  finish: { icon: CircleDot, label: "Unfinished" },
} as const;

/** The best way out, and the others until they are too many to weigh at a glance. */
function Fixes({ fixes }: { fixes: readonly Fix[] }) {
  const [all, setAll] = useState(false);
  if (fixes.length === 0) return null;
  const shown = all || fixes.length <= 3 ? fixes : fixes.slice(0, 1);
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {shown.map((fix) => (
        <Button key={fix.label} size="xs" variant="outline" onClick={() => setup.applyFix(fix)}>
          {fix.app ? <AppIcon id={fix.app} name={fix.label} className="size-4" /> : null}
          {fix.label}
        </Button>
      ))}
      {shown.length < fixes.length ? (
        <Button size="xs" variant="ghost" onClick={() => setAll(true)}>
          Choose which
        </Button>
      ) : null}
    </div>
  );
}

/** Every conflict shows. Advice that can wait leaves room for the plan. */
function firstOf(insights: readonly Insight[]): readonly Insight[] {
  const limit = Math.max(insights.filter((insight) => insight.kind === "conflict").length, 2);
  // "Show 1 more" takes as much room as a title.
  return insights.length <= limit + 1 ? insights : insights.slice(0, limit);
}

/** What an experienced friend would point out, each with a way out in one click. */
export function Insights({ insights, hidden }: { insights: readonly Insight[]; hidden: number }) {
  const [all, setAll] = useState(false);
  if (insights.length === 0 && hidden === 0) return null;
  const shown = all ? insights : firstOf(insights);
  return (
    <section aria-label="Worth a look" className="border-b">
      {shown.length > 0 ? (
        <ul>
          {shown.map((insight) => {
            const { icon: Icon, label } = KIND[insight.kind];
            return (
              <li key={insight.id} className="flex gap-3 border-b px-5 py-3 last:border-b-0">
                <Icon aria-label={label} className={cn("mt-0.5 size-4 shrink-0 stroke-[1.75]", insight.kind === "conflict" ? "text-danger" : "text-faint")} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-pretty">{insight.title}</p>
                  <p className="mt-0.5 text-[13px] text-pretty text-faint">{insight.why}</p>
                  <Fixes fixes={insight.fixes} />
                </div>
                {insight.kind === "conflict" && !insight.maybe ? null : (
                  <Button variant="ghost" size="icon-sm" className="-mt-1 -mr-2" aria-label={`Hide: ${insight.title}`} onClick={() => setup.dismiss(insight.id)}>
                    <X />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {shown.length < insights.length ? (
        <button type="button" onClick={() => setAll(true)} className="flex min-h-10 w-full items-center gap-3 border-t px-5 text-left text-[13px] font-medium text-soft transition-colors hover:bg-fill hover:text-ink">
          <ChevronDown aria-hidden className="size-4 shrink-0 stroke-[1.75] text-faint" />
          Show {insights.length - shown.length} more
        </button>
      ) : hidden > 0 ? (
        <button type="button" onClick={() => setup.restoreDismissed()} className="flex min-h-10 w-full items-center gap-3 px-5 text-left text-[13px] text-faint transition-colors not-first:border-t hover:bg-fill hover:text-ink">
          <Eye aria-hidden className="size-4 shrink-0 stroke-[1.75]" />
          Show {hidden} hidden
        </button>
      ) : null}
    </section>
  );
}

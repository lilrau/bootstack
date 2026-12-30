import { CATALOG, CATEGORIES, getApp } from "@bootstack/core";
import { memo } from "react";
import { Cell } from "@/components/cell";
import { setup } from "@/lib/setup-store";
import { cn } from "@/lib/utils";
import type { AutomaticPlan } from "./filters";

interface CatalogMapProps {
  automatic: AutomaticPlan;
  selected: ReadonlySet<string>;
  /** Source of the apps in the setup, which may differ from the automatic one. */
  sources: ReadonlyMap<string, Parameters<typeof Cell>[0]["source"]>;
  current: string | null;
  onJump: (category: string) => void;
}

const byCategory = CATEGORIES.map((category) => ({ ...category, apps: CATALOG.filter((app) => app.category === category.id) }));

/**
 * The whole catalog at a glance, one square per app. The squares are a shortcut
 * for the mouse; everything they do is also in the list, with names.
 */
export const CatalogMap = memo(function CatalogMap({ automatic, selected, sources, current, onJump }: CatalogMapProps) {
  return (
    <nav aria-label="Categories">
      <ul>
        {byCategory.map((category) => {
          const count = category.apps.filter((app) => selected.has(app.id)).length;
          return (
            <li key={category.id} className="relative">
              <button
                type="button"
                aria-current={current === category.id ? "true" : undefined}
                onClick={() => onJump(category.id)}
                className={cn(
                  "flex w-full flex-col gap-1.5 px-5 py-2 text-left transition-colors hover:bg-fill focus-visible:-outline-offset-2",
                  current === category.id && "bg-fill before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-ink",
                )}
              >
                <span className="flex w-full items-baseline justify-between text-[13px]">
                  <span className={current === category.id ? "font-semibold" : "font-medium"}>{category.name}</span>
                  <span className="font-mono text-[11px] text-faint">
                    {count > 0 ? count : ""}
                    <span className="sr-only">{count > 0 ? ` of ${category.apps.length} chosen` : `${category.apps.length} apps`}</span>
                  </span>
                </span>
                <span
                  aria-hidden
                  className="flex flex-wrap gap-0.5"
                  onClick={(event) => {
                    const id = (event.target as HTMLElement).closest<HTMLElement>("[data-app]")?.dataset.app;
                    if (!id) return;
                    event.stopPropagation();
                    setup.toggleApp(id);
                  }}
                >
                  {category.apps.map((app, index) => {
                    const on = selected.has(app.id);
                    return (
                      <span key={app.id} data-app={app.id} title={getApp(app.id)?.name} className="-m-px p-px hover:opacity-60">
                        <Cell source={(on ? sources.get(app.id) : undefined) ?? automatic.get(app.id)?.resolution?.source ?? null} on={on} delay={index * 6} className="block size-[9px]" />
                      </span>
                    );
                  })}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
});

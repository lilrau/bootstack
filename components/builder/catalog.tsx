"use client";

import { customKey, customPackageError, DISTROS, packageText, sourceTag, type Plan, type Profile } from "@bootstack/core";
import { Plus, Search, X } from "lucide-react";
import type { RefObject } from "react";
import { Cell } from "@/components/cell";
import { Button } from "@/components/ui/button";
import { inputClasses } from "@/components/ui/input";
import { Keycap } from "@/components/ui/keycap";
import { setup } from "@/lib/setup-store";
import { cn } from "@/lib/utils";
import { AppRow } from "./app-row";
import { CustomForm } from "./custom-form";
import type { AutomaticPlan, CatalogFilters, CatalogGroup } from "./filters";

export const SEARCH_ID = "catalog-search";
export const groupId = (id: string) => `group-${id}`;

interface CatalogProps {
  profile: Profile;
  plan: Plan;
  automatic: AutomaticPlan;
  selected: ReadonlySet<string>;
  groups: readonly CatalogGroup[];
  filters: CatalogFilters;
  onFilter: (filters: CatalogFilters) => void;
  active: string | null;
  expanded: string | null;
  onFocusApp: (id: string) => void;
  onToggleDetails: (id: string) => void;
  /** Observed to tell which category is on screen. */
  listRef: RefObject<HTMLDivElement | null>;
}

export function Catalog({ profile, plan, automatic, selected, groups, filters, onFilter, active, expanded, onFocusApp, onToggleDetails, listRef }: CatalogProps) {
  const items = new Map(plan.items.map((item) => [item.key, item]));
  const { distro } = profile;
  const query = filters.query.trim();
  const customs = profile.custom.filter((item) => query === "" || item.name.includes(query));
  const first = groups[0]?.apps[0]?.id;
  const visible = groups.some((group) => group.apps.some((app) => app.id === active));
  const existing = new Set(profile.custom.map((item) => `${item.manager}:${item.name}`));
  const offer = query !== "" && !existing.has(`${DISTROS[distro].manager}:${query}`) && !existing.has(`native:${query}`) && customPackageError("native", query) === null && !groups.some((group) => group.apps.some((app) => app.id === query || app.name.toLowerCase() === query.toLowerCase()));

  return (
    <div ref={listRef}>
      <div className="sticky top-14 z-20 flex h-14 items-center gap-2 border-b bg-panel px-4 lg:top-0 lg:px-5 short:top-0">
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 stroke-[1.75] text-faint" />
          <input
            id={SEARCH_ID}
            type="search"
            aria-label="Search apps"
            placeholder={`Search ${automatic.size} apps, or type any package name`}
            value={filters.query}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => onFilter({ ...filters, query: event.target.value })}
            className={cn(inputClasses, "h-9 pr-9 pl-9 [&::-webkit-search-cancel-button]:hidden")}
          />
          {filters.query === "" ? (
            <Keycap keys="/" className="pointer-events-none absolute top-2 right-2 hidden lg:inline-flex" />
          ) : (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => onFilter({ ...filters, query: "" })}
              className="absolute top-1/2 right-1 flex size-7 -translate-y-1/2 items-center justify-center rounded-[4px] text-faint hover:text-ink"
            >
              <X aria-hidden className="size-4 stroke-[1.75]" />
            </button>
          )}
        </div>
        <button
          type="button"
          aria-pressed={filters.onlySelected}
          onClick={() => onFilter({ ...filters, onlySelected: !filters.onlySelected })}
          className="h-9 shrink-0 rounded-md border border-edge/60 px-3 text-sm transition-colors hover:border-edge aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-page"
        >
          In my setup
        </button>
      </div>

      {groups.map((group) => {
        const count = group.apps.filter((app) => selected.has(app.id)).length;
        return (
          <section key={group.id} id={groupId(group.id)} data-group={group.id} aria-labelledby={`${groupId(group.id)}-name`} className="scroll-mt-28 lg:scroll-mt-14">
            <div className="sticky top-28 z-10 flex h-10 items-center justify-between border-b bg-panel px-4 lg:top-14 lg:px-5 short:static">
              <h2 id={`${groupId(group.id)}-name`} className="text-sm font-semibold">
                {group.name}
              </h2>
              <p className="font-mono text-[11px] text-faint">{count > 0 && !filters.onlySelected ? `${count} of ${group.apps.length}` : group.apps.length}</p>
            </div>
            <ul className="render-lazily" style={{ containIntrinsicSize: `auto ${group.apps.length * 41}px` }}>
              {group.apps.map((app) => {
                const item = items.get(`app:${app.id}`) ?? automatic.get(app.id);
                return item ? (
                  <AppRow
                    key={app.id}
                    app={app}
                    item={item}
                    distro={distro}
                    selected={selected.has(app.id)}
                    expanded={expanded === app.id}
                    tabbable={visible ? active === app.id : app.id === first}
                    onFocus={onFocusApp}
                    onToggleDetails={onToggleDetails}
                  />
                ) : null;
              })}
            </ul>
          </section>
        );
      })}

      {groups.length === 0 ? (
        <p className="px-4 py-10 text-sm text-faint lg:px-5">
          {filters.onlySelected && query === "" ? "No catalog apps in your setup yet" : `Nothing in the catalog matches "${query}"${filters.onlySelected ? " in your setup" : ""}`}
        </p>
      ) : null}

      {offer ? (
        <div className="border-b px-4 py-3 lg:px-5">
          <Button variant="outline" size="sm" onClick={() => setup.addCustom({ manager: DISTROS[distro].manager, name: query })}>
            <Plus />
            <span>
              Add <code className="font-mono text-[12px]">{query}</code> as {/^[AEIOU]/.test(DISTROS[distro].shortName) ? "an" : "a"} {DISTROS[distro].shortName} package
            </span>
          </Button>
        </div>
      ) : null}

      <section aria-labelledby="other-packages" className="pb-24 lg:pb-10">
        <div className="flex h-10 items-center justify-between border-b px-4 lg:px-5">
          <h2 id="other-packages" className="text-sm font-semibold">
            Other packages
          </h2>
          <p className="font-mono text-[11px] text-faint">{profile.custom.length || ""}</p>
        </div>
        <ul>
          {customs.map((custom) => {
            const item = items.get(customKey(custom));
            const source = item?.resolution?.source ?? null;
            return (
              <li key={customKey(custom)} data-source={source ?? "none"} className="flex h-10 items-center gap-3 border-b px-4 lg:px-5">
                <Cell source={source} className="size-4" />
                <code className="min-w-0 truncate font-mono text-[12px]">{custom.name}</code>
                <span className="min-w-0 flex-1 truncate text-[13px] text-faint">{item?.resolution ? "" : item?.reason.text}</span>
                <span className="hidden font-mono text-[11px] text-soft xl:block">{item?.resolution && packageText(item.resolution) !== custom.name ? packageText(item.resolution) : ""}</span>
                <span className="font-mono text-[11px] text-src-text">{source ? sourceTag(source, distro) : custom.manager}</span>
                <Button variant="ghost" size="icon-sm" aria-label={`Remove ${custom.name}`} className="-mr-2" onClick={() => setup.removeCustom(custom)}>
                  <X />
                </Button>
              </li>
            );
          })}
        </ul>
        <CustomForm distro={distro} existing={existing} />
      </section>
    </div>
  );
}

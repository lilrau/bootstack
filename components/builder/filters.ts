import {
  CATALOG,
  CATEGORIES,
  resolveApp,
  searchCatalog,
  type AppDefinition,
  type DistroId,
  type PlanItem,
  type Preferences,
} from "@bootstack/core";

export interface CatalogGroup {
  id: string;
  name: string;
  apps: AppDefinition[];
}

export type AutomaticPlan = ReadonlyMap<string, PlanItem>;

/** What the resolver picks for every app before any per-app choice. */
export function resolveCatalog(distro: DistroId, preferences: Preferences): AutomaticPlan {
  return new Map(CATALOG.map((app) => [app.id, resolveApp({ id: app.id }, distro, preferences)]));
}

export interface CatalogFilters {
  query: string;
  /** Only what is in the setup. */
  onlySelected: boolean;
}

/** Apps to show, in groups. A search is one group, ranked by relevance. */
export function filterCatalog({ query, onlySelected }: CatalogFilters, selected: ReadonlySet<string>): CatalogGroup[] {
  const apps = searchCatalog(query).filter((app) => !onlySelected || selected.has(app.id));
  if (query.trim() !== "") return apps.length > 0 ? [{ id: "results", name: "Results", apps }] : [];
  return CATEGORIES.map((category) => ({
    id: category.id,
    name: category.name,
    apps: apps.filter((app) => app.category === category.id),
  })).filter((group) => group.apps.length > 0);
}

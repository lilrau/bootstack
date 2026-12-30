import { CATALOG, CATEGORIES } from "@bootstack/core";
import { Logo } from "@/components/logo";

/** Same frame as the loaded page, so nothing moves when the setup arrives. */
export function BuilderSkeleton() {
  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh lg:overflow-hidden" role="status" aria-label="Loading your setup">
      <div className="flex h-14 shrink-0 items-center border-b px-4 lg:px-5">
        <Logo className="[&>span]:hidden sm:[&>span]:inline" />
      </div>
      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_420px] xl:grid-cols-[248px_minmax(0,1fr)_440px] 2xl:grid-cols-[264px_minmax(0,1fr)_500px]">
        <div className="hidden overflow-hidden border-r pt-4 xl:block">
          {CATEGORIES.map((category) => (
            <div key={category.id} className="px-5 py-2">
              <p className="text-[13px] font-medium text-faint">{category.name}</p>
              <div className="mt-1.5 flex flex-wrap gap-0.5">
                {CATALOG.filter((app) => app.category === category.id).map((app) => (
                  <span key={app.id} className="cell size-[9px]" />
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="overflow-hidden bg-panel">
          <div className="h-14 border-b" />
          {Array.from({ length: 24 }, (_, index) => (
            <div key={index} className="flex h-10 items-center gap-3 border-b px-5">
              <span className="cell size-4" />
              <span className="h-3 rounded-sm bg-fill-strong" style={{ width: 80 + ((index * 37) % 90) }} />
              <span className="h-3 rounded-sm bg-fill" style={{ width: 160 + ((index * 53) % 180) }} />
            </div>
          ))}
        </div>
        <div className="hidden border-l lg:block" />
      </div>
    </div>
  );
}

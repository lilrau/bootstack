"use client";

import { getApp, packageText, sourceName, sourcesFor, sourceTag, SOURCE_TYPES, type DistroId, type PlanItem } from "@bootstack/core";
import { ChevronDown } from "lucide-react";
import { Cell } from "@/components/cell";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { setup } from "@/lib/setup-store";

/** Where one app of the plan comes from, and the other places it could come from. */
export function SourceMenu({ item, distro }: { item: PlanItem; distro: DistroId }) {
  const app = item.kind === "app" ? getApp(item.id) : undefined;
  const source = item.resolution?.source;
  if (!source) return null;
  const tag = sourceTag(source, distro);
  if (!app || item.available.length < 2) return <span className="pr-3.5 pl-1.5 text-right font-mono text-[11px] text-src-text">{tag}</span>;
  const pinned = item.reason.code === "override";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Source of ${item.name}: ${tag}`}
        className="-my-1 -mr-1 inline-flex items-center gap-0.5 rounded-[4px] py-1 pr-0.5 pl-1.5 font-mono text-[11px] text-src-text transition-colors hover:bg-fill-strong data-[state=open]:bg-fill-strong"
      >
        {tag}
        <ChevronDown aria-hidden className="size-3.5 stroke-[1.75]" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel>{item.reason.text}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={pinned ? source : "automatic"}
          onValueChange={(value) => setup.setSource(item.id, SOURCE_TYPES.find((type) => type === value) ?? null)}
        >
          <DropdownMenuRadioItem value="automatic">Automatic</DropdownMenuRadioItem>
          {sourcesFor(app, distro).map((option) => (
            <DropdownMenuRadioItem key={option.type} value={option.type}>
              <Cell source={option.type} className="mt-1" />
              <span className="min-w-0 flex-1">
                <span className="block">{sourceName(option.type, distro)}</span>
                <span className="block font-mono text-[11px] break-all text-faint">{packageText(option, { fullAddress: true })}</span>
                {option.caveat ? <span className="mt-0.5 block text-[13px] text-pretty text-faint">{option.caveat}</span> : null}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

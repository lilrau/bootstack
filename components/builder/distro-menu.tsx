"use client";

import { DISTROS, type Coverage, type DistroId } from "@bootstack/core";
import { ChevronDown } from "lucide-react";
import { DistroIcon } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { setup } from "@/lib/setup-store";

/** Switching never loses anything, so each distro says how much of the setup it can install. */
export function DistroMenu({ distro, coverage }: { distro: DistroId; coverage: readonly Coverage[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" aria-label={`Distro: ${DISTROS[distro].name}`} className="px-3">
          <DistroIcon id={distro} />
          <span className="hidden sm:inline">{DISTROS[distro].name}</span>
          <ChevronDown className="text-faint" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuRadioGroup value={distro} onValueChange={(value) => setup.setDistro((Object.keys(DISTROS) as DistroId[]).find((id) => id === value) ?? distro)}>
          {coverage.map((entry) => (
            <DropdownMenuRadioItem key={entry.distro} value={entry.distro}>
              <DistroIcon id={entry.distro} className="mt-0.5" />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  {DISTROS[entry.distro].name}
                  {entry.total > 0 ? (
                    <span className="font-mono text-[11px] text-faint">
                      {entry.ready} of {entry.total}
                    </span>
                  ) : null}
                </span>
                <span className="block truncate text-[13px] text-faint">
                  {entry.missing.length > 0 ? `Without ${entry.missing.slice(0, 3).join(", ")}${entry.missing.length > 3 ? ` and ${entry.missing.length - 3} more` : ""}` : `Also ${DISTROS[entry.distro].derivativesLabel}`}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

"use client";

import { AUR_HELPERS, DISTROS, sourceName, SOURCE_TYPES, type AurHelper, type Profile, type SourceType } from "@bootstack/core";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Cell } from "@/components/cell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { setup } from "@/lib/setup-store";
import { cn } from "@/lib/utils";

const ABOUT: Record<SourceType, string> = {
  native: "Packages maintained by your distro",
  vendor: "The developer's own apt or dnf repository, such as Google's for Chrome",
  flatpak: "Desktop apps in a sandbox, the same on every distro",
  aur: "Community build recipes for Arch",
  snap: "Canonical's store. Needs snapd",
  script: "The project's own installer, downloaded and then run",
};
const HELPER_LABELS: Record<AurHelper, string> = { auto: "Whichever is installed", yay: "yay", paru: "paru" };

const moverId = (source: SourceType, offset: -1 | 1) => `move-${source}-${offset === 1 ? "down" : "up"}`;

function PreferencesBody({ profile }: { profile: Profile }) {
  const { preferences, distro } = profile;
  const [message, setMessage] = useState("");
  const enabled = preferences.sources;
  // Sources that are off keep their usual place at the end of the list.
  const rows = [...enabled, ...SOURCE_TYPES.filter((source) => !enabled.includes(source))];
  const change = (sources: SourceType[]) => setup.setPreferences({ ...preferences, sources });

  /** At the end of the order the pressed button turns off, so focus goes to the one that leads back. */
  const next = useRef<string | null>(null);
  useEffect(() => {
    if (next.current) document.getElementById(next.current)?.focus();
    next.current = null;
  });

  const move = (source: SourceType, offset: -1 | 1) => {
    const sources = enabled.filter((other) => other !== source);
    const position = enabled.indexOf(source) + offset;
    sources.splice(position, 0, source);
    if (position === 0) next.current = moverId(source, 1);
    if (position === sources.length - 1) next.current = moverId(source, -1);
    change(sources);
    setMessage(`${sourceName(source, distro)} is now number ${position + 1}`);
  };

  return (
    <>
      <ol className="flex flex-col">
        {rows.map((source) => {
          const position = enabled.indexOf(source);
          const on = position !== -1;
          const last = on && enabled.length === 1;
          return (
            <li key={source} className="flex items-center gap-3 border-t py-3 first:border-t-0 first:pt-0">
              <input
                type="checkbox"
                id={`source-${source}`}
                className="size-4 shrink-0 accent-ink disabled:opacity-50"
                checked={on}
                disabled={last}
                onChange={() => change(on ? enabled.filter((other) => other !== source) : [...enabled, source])}
              />
              <Cell source={source} on={on} />
              <label htmlFor={`source-${source}`} className={cn("min-w-0 flex-1", !on && "text-faint")}>
                <span className="block text-sm font-medium">{sourceName(source, distro)}</span>
                <span className="block text-[13px] leading-5 text-pretty text-faint">{ABOUT[source]}</span>
              </label>
              <Button
                variant="ghost"
                size="icon-sm"
                id={moverId(source, -1)}
                aria-label={`Move ${sourceName(source, distro)} up`}
                disabled={!on || position === 0}
                onClick={() => move(source, -1)}
              >
                <ArrowUp />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                id={moverId(source, 1)}
                aria-label={`Move ${sourceName(source, distro)} down`}
                disabled={!on || position === enabled.length - 1}
                onClick={() => move(source, 1)}
              >
                <ArrowDown />
              </Button>
            </li>
          );
        })}
      </ol>
      <p className="sr-only" aria-live="polite">
        {message}
      </p>
      {DISTROS[distro].manager === "pacman" ? (
        <div className="mt-2 flex items-center justify-between gap-4 border-t pt-5">
          <label htmlFor="aur-helper" className="text-sm">
            <span className="block font-medium">AUR helper</span>
            <span className="block text-[13px] leading-5 text-faint">Built from the AUR if you have none</span>
          </label>
          <Select
            id="aur-helper"
            className="w-48 shrink-0"
            value={preferences.aurHelper}
            onChange={(event) => setup.setPreferences({ ...preferences, aurHelper: event.target.value as AurHelper })}
          >
            {AUR_HELPERS.map((helper) => (
              <option key={helper} value={helper}>
                {HELPER_LABELS[helper]}
              </option>
            ))}
          </Select>
        </div>
      ) : null}
    </>
  );
}

export function PreferencesDialog({ profile, open, onOpenChange }: { profile: Profile; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Source order"
        description="Each app comes from the first source that has it. A source with a known drawback for an app is used only when nothing else works"
      >
        <PreferencesBody profile={profile} />
      </DialogContent>
    </Dialog>
  );
}

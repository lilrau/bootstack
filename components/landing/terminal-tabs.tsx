"use client";

import { useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface TerminalTab {
  id: string;
  name: string;
  detail: string;
  frame: ReactNode;
}

/** The views of the terminal app. The frames come drawn from the server. */
export function TerminalTabs({ tabs }: { tabs: readonly TerminalTab[] }) {
  const [current, setCurrent] = useState(0);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const offset = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    const next = (current + offset + tabs.length) % tabs.length;
    setCurrent(next);
    document.getElementById(`terminal-tab-${tabs[next]?.id}`)?.focus();
  };
  return (
    <div>
      <div role="tablist" aria-label="Views of the terminal app" onKeyDown={onKeyDown} className="grid gap-x-8 sm:grid-cols-3">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            id={`terminal-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={index === current}
            aria-controls="terminal-view"
            tabIndex={index === current ? 0 : -1}
            onClick={() => setCurrent(index)}
            className={cn("flex flex-col border-t-2 py-3 text-left transition-colors", index === current ? "border-ink" : "border-line text-soft hover:border-edge hover:text-ink")}
          >
            <span className="text-sm font-semibold">{tab.name}</span>
            <span className="text-sm leading-6 text-pretty text-faint">{tab.detail}</span>
          </button>
        ))}
      </div>
      <div id="terminal-view" role="tabpanel" aria-labelledby={`terminal-tab-${tabs[current]?.id}`} tabIndex={0} className="@container mt-4">
        <div className="w-fit rounded-xl border bg-page p-3 sm:p-5">{tabs[current]?.frame}</div>
      </div>
    </div>
  );
}

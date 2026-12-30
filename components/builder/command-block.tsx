"use client";

import type { Action } from "@bootstack/core";
import { useState } from "react";
import { CopyButton } from "@/components/ui/copy-button";
import { cn } from "@/lib/utils";

const asText = (action: Action) => (action.type === "run" ? action.command : `# ${action.path}\n${action.content}`);

/** The exact commands of a task: three lines at first, all of them on request. */
export function CommandBlock({ actions, label }: { actions: readonly Action[]; label: string }) {
  const [open, setOpen] = useState(false);
  if (actions.length === 0) return null;
  // About 52 characters fit in a line of the panel.
  const lines = actions.flatMap((action) => asText(action).split("\n")).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 52)), 0);
  const long = lines > 4;
  return (
    <div className="group/block relative rounded-md bg-fill">
      <div className={cn("scrollbar-thin overflow-y-auto px-3 py-2 font-mono text-[11px] leading-[18px] text-soft pointer-coarse:pr-10", long && (open ? "max-h-80" : "max-h-[62px] overflow-hidden"))}>
        {actions.map((action, index) => (
          <p key={index} className="pl-4 -indent-4 break-words whitespace-pre-wrap">
            {action.type === "run" ? (
              <>
                <span aria-hidden className="text-faint select-none">
                  ${" "}
                </span>
                {action.command}
              </>
            ) : (
              <>
                <span className="text-faint">write {action.path}</span>
                {`\n${action.content}`}
              </>
            )}
          </p>
        ))}
      </div>
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={cn(
            "flex w-full items-center rounded-b-md px-3 pb-1.5 text-left text-[12px] font-medium text-soft hover:text-ink focus-visible:-outline-offset-2",
            !open && "relative -mt-5 bg-linear-to-t from-[color-mix(in_oklch,var(--ink)_5%,var(--panel))] from-50% pt-4",
          )}
        >
          {open ? "Show less" : `Show ${actions.length > 1 ? `all ${actions.length} commands` : "the whole command"}`}
        </button>
      ) : null}
      <CopyButton
        iconOnly
        variant="ghost"
        size="icon-sm"
        label={`Copy ${label}`}
        value={actions.map(asText).join("\n")}
        className="absolute top-0.5 right-0.5 bg-[color-mix(in_oklch,var(--ink)_5%,var(--panel))] opacity-0 transition-opacity group-focus-within/block:opacity-100 group-hover/block:opacity-100 pointer-coarse:opacity-100"
      />
    </div>
  );
}

import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** A native select: the platform's own picker on phones, full keyboard support everywhere. */
export function Select({ className, children, ...props }: ComponentProps<"select">) {
  return (
    <span className={cn("relative inline-flex min-w-0", className)}>
      <select
        className="h-9 w-full appearance-none truncate rounded-md border border-edge/60 bg-panel pr-8 pl-3 text-base transition-colors hover:border-edge sm:text-sm [&>option]:bg-panel"
        {...props}
      >
        {children}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 stroke-[1.75] text-faint" />
    </span>
  );
}

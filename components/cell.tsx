import type { SourceType } from "@bootstack/core";
import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

interface CellProps {
  /** `null` when nothing can install it. */
  source: SourceType | "setup" | null;
  on?: boolean;
  /** Milliseconds, to let a change run across a group of cells. */
  delay?: number;
  className?: string;
}

/** One square, one package, in the color of where it comes from. Decorative: a label always says the same in words. */
export function Cell({ source, on = true, delay = 0, className }: CellProps) {
  return (
    <span
      aria-hidden
      data-source={source ?? "none"}
      data-on={(on && source !== null) || undefined}
      className={cn("cell size-3", className)}
      {...(delay > 0 ? { style: { "--cell-delay": `${delay}ms` } as CSSProperties } : {})}
    />
  );
}

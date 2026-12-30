import { cn } from "@/lib/utils";

/** Keys written as "mod" become the platform's own modifier. */
export function Keycap({ keys, className }: { keys: string; className?: string }) {
  return (
    <kbd className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded-[3px] border border-edge/60 px-1 font-mono text-[10px] leading-none text-faint", className)}>
      {keys}
    </kbd>
  );
}

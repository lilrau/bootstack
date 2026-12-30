import { cn } from "@/lib/utils";

/** A shell prompt made of the same squares that stand for packages everywhere else. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className={cn("size-5 shrink-0 fill-current", className)}>
      <rect x="1" y="2" width="5" height="5" />
      <rect x="7" y="8" width="5" height="5" />
      <rect x="1" y="14" width="5" height="5" />
      <rect x="13" y="14" width="5" height="5" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-base font-semibold", className)}>
      <LogoMark />
      <span>BootStack</span>
    </span>
  );
}

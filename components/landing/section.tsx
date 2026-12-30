import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface SectionProps {
  id: string;
  title: string;
  lead: ReactNode;
  /** Beside the text instead of under it. */
  aside?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function Section({ id, title, lead, aside, children, className }: SectionProps) {
  const heading = (
    <div>
      <h2 id={`${id}-heading`} className="font-display max-w-[20ch] text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.04]">
        {title}
      </h2>
      <p className="mt-4 max-w-[54ch] text-base leading-7 text-pretty text-soft">{lead}</p>
    </div>
  );
  return (
    <section id={id} tabIndex={-1} aria-labelledby={`${id}-heading`} className={cn("scroll-mt-14 border-t outline-none", className)}>
      <div className="mx-auto max-w-[1240px] px-4 py-16 sm:px-6 lg:py-24">
        {aside ? (
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div className="lg:sticky lg:top-24">
              {heading}
              {children}
            </div>
            {aside}
          </div>
        ) : (
          <>
            {heading}
            <div className="mt-10">{children}</div>
          </>
        )}
      </div>
    </section>
  );
}

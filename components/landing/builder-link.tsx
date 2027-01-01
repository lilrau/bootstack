"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { useCopy, useLanding } from "./context";

/** The way to the builder, with whatever was picked. */
export function BuilderLink({ compact = false, className, ...props }: Omit<ComponentProps<typeof Link>, "href" | "children"> & { /** Shows only the end of the text on a phone. */ compact?: boolean }) {
  const copy = useCopy();
  const { picked, href } = useLanding();
  const [start, end] = picked.length > 0 ? copy.carry(picked.length) : copy.open;
  return (
    <Link {...props} href={href} className={cn("whitespace-nowrap", className)}>
      <span className={compact ? "max-sm:sr-only" : undefined}>{start}&nbsp;</span>
      <span className={compact ? "max-sm:inline-block max-sm:first-letter:uppercase" : undefined}>{end}</span>
    </Link>
  );
}

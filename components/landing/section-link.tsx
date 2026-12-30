"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

/**
 * A link to a section of the landing page that takes the focus along. Next.js
 * only scrolls, and the next Tab would go back to the header. A plain link
 * would move both, but Next.js ignores Back to an entry it did not write.
 */
export function SectionLink({ href, ...props }: ComponentProps<typeof Link> & { href: string }) {
  const [, id = ""] = href.split("#");
  return <Link {...props} href={href} onNavigate={() => document.getElementById(id)?.focus({ preventScroll: true })} />;
}

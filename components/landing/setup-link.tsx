"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { builderLink, useWallChoice } from "@/lib/wall-choice";

/** The way to the builder, with whatever was picked on the wall. */
export function SetupLink(props: Omit<ComponentProps<typeof Link>, "href" | "children">) {
  const choice = useWallChoice();
  const count = choice.apps.length;
  return (
    <Link {...props} href={builderLink(choice)}>
      {count > 0 ? `Continue with ${count} ${count === 1 ? "app" : "apps"}` : "Build your setup"}
    </Link>
  );
}

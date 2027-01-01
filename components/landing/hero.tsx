"use client";

import { CornerDownLeft } from "lucide-react";
import Link from "next/link";
import type { CSSProperties } from "react";
import { wallChoice } from "@/lib/wall-choice";
import { BuilderLink } from "./builder-link";
import { useCopy, useLanding } from "./context";
import { Keyboard } from "./keyboard/keyboard";

/** The first screen: what this is, the keyboard, and the way on. */
export function Hero() {
  const copy = useCopy();
  const { picked, distro, chosen } = useLanding();
  const { title, system, titleWidth } = copy.hero;
  const name = chosen ? system[distro.id] : "Linux";
  return (
    <section className="hero">
      {/* Links to the old section about lists still find something: the way to it is here. */}
      <span id="import" className="absolute top-0" />
      {/* What has `data-clear` is never covered by the 3D keyboard. */}
      <div className="hero-copy grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-5 px-gutter pt-2 max-sm:gap-y-4 sm:pt-5 short:sm:grid-cols-[auto_minmax(0,1fr)] short:gap-y-3 short:pt-0 lg:grid-cols-[auto_minmax(0,1fr)] lg:gap-y-7">
        <h1 className="hero-title" style={{ "--title-width": titleWidth } as CSSProperties}>
          <span data-clear className="sm:block sm:w-max">
            {title[0]}{" "}
            {/* Another element for another name, so that it comes in anew. */}
            <span key={name} className={chosen ? "hero-system" : undefined}>
              {name}
            </span>
          </span>{" "}
          <span data-clear className="sm:block sm:w-max">
            {title[1]}
          </span>
        </h1>
        <p data-clear className="max-w-[40ch] text-pretty text-lead short:max-w-[30ch] short:sm:justify-self-end lg:max-w-[32ch] lg:self-start lg:justify-self-end lg:pt-2">
          {copy.hero.lead}
        </p>
        <div data-clear className="flex w-fit flex-wrap items-center gap-x-7 gap-y-3">
          <span className="key-button">
            <BuilderLink className="after:absolute after:inset-0" />
            <CornerDownLeft aria-hidden className="size-5 stroke-[2.5]" />
          </span>
          {picked.length > 0 ? (
            <button type="button" onClick={wallChoice.clear} className="floor-link h-11 rounded-sm text-action underline decoration-2 underline-offset-[6px]">
              {copy.keyboard.clear}
            </button>
          ) : (
            <Link href="/dashboard#import" className="floor-link flex min-h-11 items-center rounded-sm text-action underline decoration-2 underline-offset-[6px]">
              {copy.hero.list}
            </Link>
          )}
        </div>
      </div>
      <Keyboard />
    </section>
  );
}

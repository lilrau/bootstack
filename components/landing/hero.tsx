"use client";

import { CornerDownLeft } from "lucide-react";
import Link from "next/link";
import { wallChoice } from "@/lib/wall-choice";
import { BuilderLink } from "./builder-link";
import { useCopy, useLanding } from "./context";
import { Keyboard } from "./keyboard/keyboard";

/** The first screen: what this is, the keyboard, and the way on. */
export function Hero({ title }: { title: readonly string[] }) {
  const copy = useCopy();
  const { picked } = useLanding();
  return (
    <section className="hero">
      <div className="px-gutter pt-2 sm:pt-5">
        <h1 className="text-hero">
          {title.map((line, index) => (
            // The space keeps the lines apart for a screen reader, and where the title wraps by itself.
            <span key={line} className="sm:block">
              {index > 0 ? " " : ""}
              {line}
            </span>
          ))}
        </h1>
        <div className="mt-5 flex flex-wrap items-center gap-x-8 gap-y-5 lg:mt-7">
          <p className="max-w-[40ch] text-lead lg:max-xl:max-w-[34ch] text-pretty">{copy.hero.lead}</p>
          <div className="flex flex-wrap items-center gap-x-7 gap-y-3 lg:ml-auto">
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
      </div>
      <Keyboard />
    </section>
  );
}

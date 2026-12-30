"use client";

import Link from "next/link";
import { GitHubIcon } from "@/components/brand-icon";
import { Logo } from "@/components/logo";
import { LOCALES, type Locale } from "@/lib/copy";
import { SITE } from "@/lib/site";
import { BuilderLink } from "./builder-link";
import { useCopy, useLocale } from "./context";

export function Header() {
  const copy = useCopy();
  const locale = useLocale();
  return (
    <header className="sticky top-0 z-(--layer-header) h-(--spacing-header) bg-scene transition-[background-color] duration-(--time-scene)">
      <div className="flex h-full items-center gap-2 px-gutter sm:gap-5">
        <Link href={LOCALES[locale].path} aria-label={copy.home} className="floor-link mr-auto flex rounded-sm">
          <Logo className="text-lg font-bold max-sm:[&>span]:hidden short:[&>span]:hidden" />
        </Link>
        <nav aria-label={copy.language} className="flex text-note">
          {(Object.keys(LOCALES) as Locale[]).map((id) => (
            <Link
              key={id}
              href={LOCALES[id].path}
              hrefLang={LOCALES[id].tag}
              lang={LOCALES[id].tag}
              aria-label={`${id.toUpperCase()}, ${LOCALES[id].name}`}
              aria-current={id === locale ? "page" : undefined}
              className="floor-link flex h-11 min-w-9 items-center justify-center rounded-sm uppercase decoration-2 underline-offset-[6px] aria-[current]:font-bold aria-[current]:underline"
            >
              {id}
            </Link>
          ))}
        </nav>
        <a href={SITE.repo} aria-label={copy.github} className="floor-link flex size-11 items-center justify-center rounded-sm max-sm:hidden short:hidden">
          <GitHubIcon className="size-5" />
        </a>
        <BuilderLink compact className="key-button key-button-small" />
      </div>
    </header>
  );
}

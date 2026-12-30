import Link from "next/link";
import { Logo } from "@/components/logo";
import { COPY, LOCALES, type Locale } from "@/lib/copy";
import { SITE } from "@/lib/site";
import { BuilderLink } from "./builder-link";

const LINK = "floor-link inline-flex min-h-11 items-center rounded-sm underline-offset-4 hover:underline";

export function Footer({ locale }: { locale: Locale }) {
  const copy = COPY[locale];
  return (
    <footer className="bg-rail text-rail-ink">
      <div className="mx-gutter flex flex-wrap items-center justify-between gap-x-10 gap-y-4 border-t border-white/20 py-6">
        <Link href={LOCALES[locale].path} aria-label={copy.home} className="flex min-h-11 items-center rounded-sm">
          <Logo className="text-lg font-bold" />
        </Link>
        <nav aria-label={copy.footer.label}>
          <ul className="flex flex-wrap gap-x-7 text-note">
            <li>
              <BuilderLink className={LINK} />
            </li>
            <li>
              <a href={`${SITE.repo}#readme`} className={LINK}>
                {copy.footer.documentation}
              </a>
            </li>
            <li>
              <a href="/schema/profile.v1.json" className={LINK}>
                {copy.footer.schema}
              </a>
            </li>
            <li>
              <a href={SITE.repo} className={LINK}>
                GitHub
              </a>
            </li>
            {(Object.keys(LOCALES) as Locale[])
              .filter((id) => id !== locale)
              .map((id) => (
                <li key={id}>
                  <Link href={LOCALES[id].path} hrefLang={LOCALES[id].tag} lang={LOCALES[id].tag} className={LINK}>
                    {LOCALES[id].name}
                  </Link>
                </li>
              ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}

import Link from "next/link";
import { Logo } from "@/components/logo";
import { SITE } from "@/lib/site";
import { SectionLink } from "./section-link";
import { BuilderLink } from "./builder-link";

const SECTIONS = [
  { name: "The plan", href: "/#plan" },
  { name: "Import", href: "/#import" },
  { name: "Catalog", href: "/#catalog" },
  { name: "Terminal", href: "/#terminal" },
  { name: "Contribute", href: "/#contribute" },
] as const;

const LINK = "transition-colors hover:text-ink";

export function Footer() {
  return (
    <footer className="border-t">
      <div className="mx-auto flex max-w-[1240px] flex-col gap-6 px-4 py-10 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
        <Link href="/" aria-label="BootStack home" className="flex self-start rounded-sm">
          <Logo />
        </Link>
        <nav aria-label="Footer">
          <ul className="flex flex-wrap gap-x-6 gap-y-3 text-sm text-faint">
            <li>
              <BuilderLink className={LINK} />
            </li>
            {SECTIONS.map((link) => (
              <li key={link.href}>
                <SectionLink href={link.href} className={LINK}>
                  {link.name}
                </SectionLink>
              </li>
            ))}
            <li>
              <a href={`${SITE.repo}#readme`} className={LINK}>
                Documentation
              </a>
            </li>
            <li>
              <a href="/schema/profile.v1.json" className={LINK}>
                Setup format (JSON Schema)
              </a>
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  );
}

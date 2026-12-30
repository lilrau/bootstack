import { Menu } from "lucide-react";
import Link from "next/link";
import { GitHubIcon } from "@/components/brand-icon";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { SITE } from "@/lib/site";
import { MobileMenu } from "./mobile-menu";
import { SectionLink } from "./section-link";
import { SetupLink } from "./setup-link";

export const SECTIONS = [
  { name: "The plan", href: "/#plan" },
  { name: "Import", href: "/#import" },
  { name: "Catalog", href: "/#catalog" },
  { name: "Terminal", href: "/#terminal" },
  { name: "Contribute", href: "/#contribute" },
] as const;

export function Navigation() {
  return (
    <header className="sticky top-0 z-30 border-b bg-page">
      <div className="mx-auto flex h-14 max-w-[1240px] items-center gap-1 px-4 sm:px-6">
        <Link href="/" aria-label="BootStack home" className="flex rounded-sm sm:mr-6">
          <Logo className="[&>span]:hidden sm:[&>span]:inline" />
        </Link>
        <nav aria-label="Main" className="hidden gap-1 lg:flex">
          {SECTIONS.map((link) => (
            <Button key={link.href} variant="ghost" size="sm" asChild>
              <SectionLink href={link.href}>{link.name}</SectionLink>
            </Button>
          ))}
        </nav>
        <div className="flex-1" />
        <Button variant="ghost" size="icon" asChild className="max-sm:hidden">
          <a href={SITE.repo} aria-label="BootStack on GitHub">
            <GitHubIcon />
          </a>
        </Button>
        <ThemeToggle />
        <MobileMenu links={[...SECTIONS, { name: "GitHub", href: SITE.repo }]} icon={<Menu />} />
        <Button asChild size="sm" className="ml-1">
          <SetupLink />
        </Button>
      </div>
    </header>
  );
}

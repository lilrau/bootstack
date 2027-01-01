import Link from "next/link";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

/** The header of a page that is neither the landing page nor the builder. */
export function Navigation() {
  return (
    <header className="border-b bg-page">
      <div className="mx-auto flex h-14 max-w-[1240px] items-center gap-2 px-4 sm:px-6">
        <Link href="/" aria-label="BootStack home" className="mr-auto flex rounded-sm">
          <Logo />
        </Link>
        <ThemeToggle />
        <Button asChild size="sm">
          <Link href="/dashboard">Open the builder</Link>
        </Button>
      </div>
    </header>
  );
}

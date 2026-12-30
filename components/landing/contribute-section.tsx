import { ArrowUpRight } from "lucide-react";
import { GitHubIcon } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { SITE } from "@/lib/site";
import { Section } from "./section";

const EXAMPLE = `{
  id: "ripgrep",
  name: "ripgrep",
  description: "Very fast recursive text search",
  category: "cli",
  tags: ["rg", "grep", "search"],
  homepage: "https://github.com/BurntSushi/ripgrep",
  native: everywhere("ripgrep", { rhel: "epel:ripgrep" }),
}`;

const LINKS = [
  { name: "Report a problem or suggest an app", href: `${SITE.repo}/issues/new` },
  { name: "Browse open issues", href: `${SITE.repo}/issues` },
  { name: "How to add an app", href: `${SITE.repo}#add-an-app-to-the-catalog` },
];

const AUTHOR = [
  { name: "Email", href: "mailto:raul.moonrocklabs@gmail.com" },
  { name: "LinkedIn", href: "https://www.linkedin.com/in/lilrau/" },
  { name: "GitHub", href: "https://github.com/lilrau" },
  { name: "Portfolio", href: "https://lilrau-portfolio.vercel.app/" },
];

export function ContributeSection() {
  return (
    <Section
      id="contribute"
      title="Missing an app? Add it in ten lines"
      lead="BootStack is free and the code is on GitHub. A catalog entry is a short object, and one command checks its names against the real repositories."
      aside={
        <div className="min-w-0">
          <div className="overflow-hidden rounded-xl border bg-panel">
            <div className="flex items-center justify-between border-b py-2 pr-2 pl-5">
              <span className="truncate font-mono text-[11px] text-faint">packages/core/src/catalog/apps/cli.ts</span>
              <CopyButton variant="ghost" size="icon-sm" value={EXAMPLE} label="Copy example" iconOnly />
            </div>
            <pre tabIndex={0} aria-label="Example of a catalog entry" className="scrollbar-thin overflow-x-auto px-5 py-4 font-mono text-[12px] leading-5 text-soft -outline-offset-2">
              {EXAMPLE}
              {"\n\n"}
              <span className="text-faint">$ </span>pnpm catalog:verify
            </pre>
          </div>
          <ul className="mt-6 text-sm">
            {LINKS.map((link) => (
              <li key={link.href} className="border-b first:border-t">
                <a href={link.href} className="group flex items-center justify-between py-3.5 font-medium">
                  {link.name}
                  <ArrowUpRight aria-hidden className="size-4 stroke-[1.75] text-faint transition-colors group-hover:text-ink" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      }
    >
      <div className="mt-8 flex flex-wrap gap-3">
        <Button asChild>
          <a href={SITE.repo}>
            <GitHubIcon />
            Star on GitHub
          </a>
        </Button>
        <CopyButton variant="outline" value={SITE.repo} label="Copy repository link" />
      </div>
      <p className="mt-10 max-w-[54ch] text-sm leading-6 text-pretty text-faint">
        Made in Brazil by Raul Souza, who is open to work and conversation:{" "}
        {AUTHOR.map((link, index) => (
          <span key={link.name}>
            {index > 0 ? ", " : ""}
            <a href={link.href} className="text-ink underline decoration-edge underline-offset-4 hover:decoration-ink">
              {link.name}
            </a>
          </span>
        ))}
      </p>
    </Section>
  );
}

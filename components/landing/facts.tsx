import { CATALOG, DISTRO_LIST } from "@bootstack/core";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { DistroGlyph } from "@/components/brand-icon";
import { CopyButton } from "@/components/ui/copy-button";
import { COPY, type Copy, type Locale } from "@/lib/copy";
import { SITE } from "@/lib/site";

const FILE = "/cli/bootstack.mjs";
const COMMAND = `curl -fsSLO ${SITE.url}${FILE} && node bootstack.mjs`;

/** "ubuntu-24.04" is "24.04", and a release without a number is described. */
function releaseName(id: string, distro: string, words: Copy["facts"]["releases"]): string {
  if (id === "arch") return words.rolling;
  if (id === distro) return words.current;
  const name = id.slice(distro.length + 1).replaceAll("-", " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** What is left to know, for those who use Linux. The numbers come from the catalog. */
export function Facts({ locale }: { locale: Locale }) {
  const { label, catalog, releases, terminal, contribute } = COPY[locale].facts;
  return (
    <div role="group" aria-label={label} className="bg-rail text-rail-ink">
      <div className="px-gutter pt-10 lg:pt-16">
        <Fact id="catalog" title={catalog(CATALOG.length, DISTRO_LIST.length)}>
          <ul className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {DISTRO_LIST.map((distro) => (
              <li key={distro.id} className="flex items-center gap-3">
                <DistroGlyph id={distro.id} />
                <span className="font-bold">{distro.shortName}</span>
                <span className="text-note text-rail-soft">{distro.releases.map((release) => releaseName(release, distro.id, releases)).join(", ")}</span>
              </li>
            ))}
          </ul>
        </Fact>
        <Fact id="terminal" title={terminal.title} text={terminal.text}>
          <div className="command-line">
            <code className="min-w-0 flex-1 font-mono text-note leading-6 break-words">
              {/* Breaks where it reads best. */}
              <span className="inline-block">
                curl -fsSLO {SITE.url}
                <wbr />
                {FILE} &amp;&amp;
              </span>{" "}
              <span className="inline-block">node bootstack.mjs</span>
            </code>
            <CopyButton variant="ghost" value={COMMAND} label={terminal.copy} copied={terminal.copied} failed={terminal.failed} iconOnly className="size-11 text-rail-ink hover:bg-white/10 hover:text-rail-ink" />
          </div>
        </Fact>
        <Fact id="contribute" title={contribute.title} text={contribute.text}>
          <ul className="flex flex-wrap gap-x-8 gap-y-1">
            {[
              { name: contribute.add, href: `${SITE.repo}#add-an-app-to-the-catalog` },
              { name: contribute.report, href: `${SITE.repo}/issues/new` },
            ].map(({ name, href }) => (
              <li key={href}>
                <a href={href} className="floor-link inline-flex min-h-11 items-center gap-1.5 rounded-sm text-action underline decoration-2 underline-offset-[6px]">
                  {name}
                  <ArrowUpRight aria-hidden className="size-5" />
                </a>
              </li>
            ))}
          </ul>
        </Fact>
      </div>
    </div>
  );
}

function Fact({ id, title, text, children }: { id: string; title: string; text?: string; children: ReactNode }) {
  return (
    <section id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className="fact">
      <div>
        <h2 id={`${id}-title`} className="max-w-[24ch] text-command text-balance">
          {title}
        </h2>
        {text ? <p className="mt-3 max-w-[46ch] text-pretty text-rail-soft">{text}</p> : null}
      </div>
      {children}
    </section>
  );
}

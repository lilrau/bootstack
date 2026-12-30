import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { AppIcon } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import type { migration } from "@/lib/landing";
import { Section } from "./section";

/** One real package list, taken through the importer when the site is built. */
export function ImportSection({ moved }: { moved: ReturnType<typeof migration> }) {
  return (
    <Section
      id="import"
      title="Bring the machine you already have"
      lead="Paste what pacman, apt, dnf, zypper, apk, flatpak or snap prints, or the install script you wrote three years ago. You see what each name becomes before anything is added, even on another distro."
      className="bg-panel"
      aside={
        <div className="min-w-0 rounded-xl border bg-page">
          <table className="w-full table-fixed text-sm">
            <caption className="sr-only">What a package list from {moved.from} becomes on Fedora</caption>
            <thead>
              <tr className="border-b text-left text-[13px] text-faint">
                <th scope="col" className="w-[46%] py-3 pl-5 font-normal">
                  <span className="font-mono text-[11px]">pacman -Qe</span> on Arch
                </th>
                <th scope="col" className="py-3 pr-5 font-normal">
                  Installed on Fedora
                </th>
              </tr>
            </thead>
            <tbody>
              {moved.apps.map((app) => (
                <tr key={app.id} data-source={app.source} className="border-b">
                  <td className="truncate py-2.5 pr-3 pl-5 font-mono text-[11px] text-soft">{app.before}</td>
                  <td className="py-2.5 pr-5">
                    <span className="flex items-center gap-3">
                      <ArrowRight aria-hidden className="size-3.5 shrink-0 stroke-[1.75] text-faint" />
                      <AppIcon id={app.id} name={app.name} className="size-[18px] max-sm:hidden" />
                      <span className="min-w-0 truncate font-mono text-[11px]">{app.after}</span>
                      <span className="ml-auto flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-src-text">
                        <span aria-hidden className="size-2 bg-src" />
                        {app.tag}
                      </span>
                    </span>
                  </td>
                </tr>
              ))}
              <tr>
                <td className="py-3 pr-3 pl-5 font-mono text-[11px] text-faint">{moved.system.join(", ")}</td>
                <td className="py-3 pr-5 text-[13px] text-faint">Only useful on Arch, so it stays behind</td>
              </tr>
            </tbody>
          </table>
        </div>
      }
    >
      <Button asChild variant="outline" className="mt-8">
        <Link href="/dashboard#import">Try it with your list</Link>
      </Button>
    </Section>
  );
}

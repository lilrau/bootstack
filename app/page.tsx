import type { Metadata } from "next";
import { CatalogSection } from "@/components/landing/catalog-section";
import { ContributeSection } from "@/components/landing/contribute-section";
import { Footer } from "@/components/landing/footer";
import { Hero } from "@/components/landing/hero";
import { ImportSection } from "@/components/landing/import-section";
import { Navigation } from "@/components/landing/navigation";
import { PlanSection } from "@/components/landing/plan-section";
import { SmoothScroll } from "@/components/landing/smooth-scroll";
import { TerminalSection } from "@/components/landing/terminal-section";
import { migration, samplePlan, wall } from "@/lib/landing";

export const metadata: Metadata = { alternates: { canonical: "/" } };

export default function Home() {
  const catalog = wall();
  return (
    <>
      <SmoothScroll />
      <Navigation />
      <main id="content" tabIndex={-1} className="scroll-mt-14 outline-none">
        <Hero wall={catalog} />
        <PlanSection plan={samplePlan()} />
        <ImportSection moved={migration()} />
        <CatalogSection wall={catalog} />
        <TerminalSection />
        <ContributeSection />
      </main>
      <Footer />
    </>
  );
}

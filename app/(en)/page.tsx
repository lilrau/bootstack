import { CatalogSection } from "@/components/landing/catalog-section";
import { ContributeSection } from "@/components/landing/contribute-section";
import { Footer } from "@/components/landing/footer";
import { ImportSection } from "@/components/landing/import-section";
import { Landing } from "@/components/landing/landing";
import { PlanSection } from "@/components/landing/plan-section";
import { TerminalSection } from "@/components/landing/terminal-section";
import { migration, samplePlan, wall } from "@/lib/landing";
import { landingMetadata } from "@/lib/metadata";

export const metadata = landingMetadata("en");

export default function Home() {
  const catalog = wall();
  return (
    <Landing locale="en" wall={catalog} footer={<Footer />}>
      <PlanSection plan={samplePlan()} />
      <ImportSection moved={migration()} />
      <CatalogSection wall={catalog} />
      <TerminalSection />
      <ContributeSection />
    </Landing>
  );
}

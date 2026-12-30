import { CatalogSection } from "@/components/landing/catalog-section";
import { ContributeSection } from "@/components/landing/contribute-section";
import { Footer } from "@/components/landing/footer";
import { Landing } from "@/components/landing/landing";
import { TerminalSection } from "@/components/landing/terminal-section";
import { wall } from "@/lib/landing";
import { landingMetadata } from "@/lib/metadata";

export const metadata = landingMetadata("en");

export default function Home() {
  const catalog = wall();
  return (
    <Landing locale="en" wall={catalog} footer={<Footer />}>
      <CatalogSection wall={catalog} />
      <TerminalSection />
      <ContributeSection />
    </Landing>
  );
}

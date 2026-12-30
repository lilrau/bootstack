import { Landing } from "@/components/landing/landing";
import { wall } from "@/lib/landing";
import { landingMetadata, landingViewport } from "@/lib/metadata";

export const metadata = landingMetadata("pt");
export const viewport = landingViewport;

export default function Home() {
  return <Landing locale="pt" wall={wall()} />;
}

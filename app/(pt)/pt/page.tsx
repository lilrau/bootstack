import { Landing } from "@/components/landing/landing";
import { wall } from "@/lib/landing";
import { landingMetadata } from "@/lib/metadata";

export const metadata = landingMetadata("pt");

export default function Home() {
  return <Landing locale="pt" wall={wall()} />;
}

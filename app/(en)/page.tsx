import { Landing } from "@/components/landing/landing";
import { wall } from "@/lib/landing";
import { landingMetadata } from "@/lib/metadata";

export const metadata = landingMetadata("en");

export default function Home() {
  return <Landing locale="en" wall={wall()} />;
}

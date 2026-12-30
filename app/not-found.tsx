import type { Metadata } from "next";
import Link from "next/link";
import { Navigation } from "@/components/landing/navigation";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <>
      <Navigation />
      <main id="content" tabIndex={-1} className="mx-auto max-w-[1240px] px-4 py-20 outline-none sm:px-6 lg:py-28">
        <p className="font-mono text-[13px] text-faint">E: Unable to locate page</p>
        <h1 className="font-display mt-4 text-[clamp(2rem,4.4vw,3.5rem)] leading-none">Nothing at this address</h1>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button asChild>
            <Link href="/dashboard">Build your setup</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/">Go to the start page</Link>
          </Button>
        </div>
      </main>
    </>
  );
}

import type { Metadata } from "next";
import { Special_Gothic } from "next/font/google";
import { Builder } from "@/components/builder/builder";

export const metadata: Metadata = {
  title: "Build your setup",
  description: "Pick apps, choose where each one comes from, and get an install script for your Linux distro.",
  alternates: { canonical: "/dashboard" },
};

/* The same font as in the root layout. Here it is needed at once, and next/font only preloads for the page that says so. */
const sans = Special_Gothic({ subsets: ["latin"], axes: ["wdth"], adjustFontFallback: false });

export default function DashboardPage() {
  return (
    <>
      <style>{`:root { --font-special-gothic: ${sans.style.fontFamily}; }`}</style>
      <Builder />
    </>
  );
}

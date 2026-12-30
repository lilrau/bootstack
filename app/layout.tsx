import { Analytics } from "@vercel/analytics/next";
import type { Metadata, Viewport } from "next";
import { Martian_Mono, Special_Gothic } from "next/font/google";
import type { ReactNode } from "react";
import { SkipLink } from "@/components/landing/skip-link";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/toaster";
import { SITE } from "@/lib/site";
import "./globals.css";

const sans = Special_Gothic({ subsets: ["latin", "latin-ext"], axes: ["wdth"], variable: "--font-special-gothic", adjustFontFallback: false });
const mono = Martian_Mono({ subsets: ["latin", "latin-ext"], axes: ["wdth"], variable: "--font-martian-mono" });

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: "BootStack: reinstall Linux without starting over", template: "%s | BootStack" },
  description: SITE.description,
  // Title and description are left out, so that a link preview takes those of its own page.
  openGraph: { type: "website", siteName: "BootStack" },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f5f7" },
    { media: "(prefers-color-scheme: dark)", color: "#0f1218" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="font-sans antialiased">
        <SkipLink />
        <ThemeProvider>
          {children}
          <Toaster />
        </ThemeProvider>
        {/* The script only exists on Vercel; anywhere else it would be a 404. */}
        {process.env.VERCEL ? <Analytics /> : null}
      </body>
    </html>
  );
}

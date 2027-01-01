import { Analytics } from "@vercel/analytics/next";
import { Martian_Mono, Special_Gothic } from "next/font/google";
import type { ReactNode } from "react";
import { SkipLink } from "@/components/landing/skip-link";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/toaster";
import "@/app/globals.css";

/** Only the builder writes in it. Not preloaded: the landing page would fetch it too, which has another font, because it fetches the builder ahead. */
const sans = Special_Gothic({ subsets: ["latin", "latin-ext"], axes: ["wdth"], variable: "--font-special-gothic", adjustFontFallback: false, preload: false });
const mono = Martian_Mono({ subsets: ["latin"], axes: ["wdth"], variable: "--font-martian-mono" });

/** What every page has around it. Each language has its own root layout, because only that one can set the language of the document. */
export function RootDocument({ lang, skip, children }: Readonly<{ lang: string; skip: string; children: ReactNode }>) {
  return (
    <html lang={lang} className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="font-sans antialiased">
        <SkipLink label={skip} />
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

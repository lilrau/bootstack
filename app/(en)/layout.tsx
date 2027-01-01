import type { ReactNode } from "react";
import { RootDocument } from "@/components/root-document";
import { COPY, LOCALES } from "@/lib/copy";
import { siteMetadata, siteViewport } from "@/lib/metadata";

export const metadata = siteMetadata("en");
export const viewport = siteViewport;

export default function EnglishLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <RootDocument lang={LOCALES.en.tag} skip={COPY.en.skip}>
      {children}
    </RootDocument>
  );
}

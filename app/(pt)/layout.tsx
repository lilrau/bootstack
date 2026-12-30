import type { ReactNode } from "react";
import { RootDocument } from "@/components/root-document";
import { COPY, LOCALES } from "@/lib/copy";
import { siteMetadata, siteViewport } from "@/lib/metadata";

export const metadata = siteMetadata("pt");
export const viewport = siteViewport;

export default function PortugueseLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <RootDocument lang={LOCALES.pt.tag} skip={COPY.pt.skip}>
      {children}
    </RootDocument>
  );
}

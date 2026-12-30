import type { Metadata, Viewport } from "next";
import { COPY, LOCALES, type Locale } from "@/lib/copy";
import { SITE } from "@/lib/site";

/** What the pages of a language have in common. */
export function siteMetadata(locale: Locale): Metadata {
  const { title, description } = COPY[locale].meta;
  return {
    metadataBase: new URL(SITE.url),
    title: { default: title, template: "%s | BootStack" },
    description,
    // Title and description are left out, so that a link preview takes those of its own page.
    openGraph: { type: "website", siteName: "BootStack", locale: LOCALES[locale].openGraph },
    twitter: { card: "summary_large_image" },
  };
}

export function landingMetadata(locale: Locale): Metadata {
  return {
    alternates: {
      canonical: LOCALES[locale].path,
      languages: { ...Object.fromEntries(Object.values(LOCALES).map(({ tag, path }) => [tag, path])), "x-default": LOCALES.en.path },
    },
  };
}

export const siteViewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f5f7" },
    { media: "(prefers-color-scheme: dark)", color: "#0f1218" },
  ],
};

/** The floor of the distro it opens with. `Floor` follows the choice. */
export const landingViewport: Viewport = { themeColor: "#d13f08" };

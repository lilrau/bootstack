"use client";

import { useTheme } from "next-themes";
import { Toaster as Sonner } from "sonner";
import { useMediaQuery } from "@/lib/use-media-query";

export function Toaster() {
  const { resolvedTheme } = useTheme();
  const wide = useMediaQuery("(min-width: 1024px)");
  return (
    <Sonner
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      position="bottom-center"
      // Above the bottom bar of the builder, and centered on the catalog so it never covers the panel's buttons.
      offset={{ bottom: wide ? 24 : 88 }}
      mobileOffset={{ bottom: 88 }}
      className="lg:-ml-[210px]! 2xl:-ml-[250px]!"
      toastOptions={{
        style: {
          background: "var(--panel)",
          color: "var(--ink)",
          border: "1px solid var(--line)",
          borderRadius: "8px",
          fontFamily: "var(--font-special-gothic), system-ui, sans-serif",
        },
      }}
    />
  );
}

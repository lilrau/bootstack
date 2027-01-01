"use client";

import { useEffect, type ReactNode } from "react";
import { CHOICE_KEY } from "@/lib/wall-choice";
import { useLanding } from "./context";

/** Runs while the page is still being read, so that a distro chosen before shows its color from the first frame. */
const REMEMBER = `try{const d=JSON.parse(sessionStorage.getItem(${JSON.stringify(CHOICE_KEY)})).distro;if(d)document.currentScript.parentElement.dataset.scene=d}catch{}`;

/** The ground everything stands on, in the color of the distro. */
export function Floor({ className, children }: { className?: string; children: ReactNode }) {
  const { distro } = useLanding();
  // The browser of a phone paints its own bars in it, too.
  useEffect(() => {
    const probe = document.createElement("i");
    probe.dataset.scene = distro.id;
    document.body.append(probe);
    const color = getComputedStyle(probe).getPropertyValue("--scene").trim();
    probe.remove();
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
  }, [distro.id]);
  return (
    <div data-scene={distro.id} className={`floor ${className ?? ""}`} suppressHydrationWarning>
      <script dangerouslySetInnerHTML={{ __html: REMEMBER }} />
      {children}
    </div>
  );
}

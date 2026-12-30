import type { ReactNode } from "react";
import type { Locale } from "@/lib/copy";
import type { Wall } from "@/lib/landing";
import { cn } from "@/lib/utils";
import { LandingProvider } from "./context";
import { DistroDock } from "./distro-dock";
import { Floor } from "./floor";
import { landingFont } from "./font";
import { Header } from "./header";
import { Hero } from "./hero";
import { SmoothScroll } from "./smooth-scroll";
import { STAGE_ID } from "./scene/stage-id";
import { Steps } from "./story/steps";
import { Story } from "./story/story";

/** The whole page, in one language. */
export function Landing({ locale, wall, footer, children }: { locale: Locale; wall: Wall; footer?: ReactNode; children?: ReactNode }) {
  return (
    <LandingProvider locale={locale} wall={wall}>
      <SmoothScroll />
      <Floor className={cn(landingFont.variable, "font-landing")}>
        <Header />
        <main id="content" tabIndex={-1} className="scroll-mt-(--spacing-header) outline-none">
          <div className="story">
            {/* The 3D scene moves in here when it tells the whole story. */}
            <div id={STAGE_ID} className="story-stage" />
            <Hero />
            <Story />
            <Steps />
            <DistroDock />
          </div>
          {children ? <div className="bg-page font-sans text-ink">{children}</div> : null}
        </main>
        {footer ? <div className="bg-page font-sans text-ink">{footer}</div> : null}
      </Floor>
    </LandingProvider>
  );
}

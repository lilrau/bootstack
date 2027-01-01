import type { Locale } from "@/lib/copy";
import type { Wall } from "@/lib/landing";
import { cn } from "@/lib/utils";
import { LandingProvider } from "./context";
import { DistroDock } from "./distro-dock";
import { Facts } from "./facts";
import { Floor } from "./floor";
import { landingFont } from "./font";
import { Footer } from "./footer";
import { Header } from "./header";
import { Hero } from "./hero";
import { Signature } from "./signature";
import { SmoothScroll } from "./smooth-scroll";
import { STAGE_ID } from "./scene/stage-id";
import { Steps } from "./story/steps";
import { Story } from "./story/story";

/** The whole page, in one language. */
export function Landing({ locale, wall }: { locale: Locale; wall: Wall }) {
  return (
    <LandingProvider locale={locale} wall={wall}>
      <SmoothScroll />
      <Floor className={cn(landingFont.variable, "font-landing")}>
        <Header />
        <main id="content" tabIndex={-1} className="scroll-mt-(--spacing-header) outline-none">
          <div className="story">
            {/* The 3D scene moves in here when it tells the whole story. */}
            <div id={STAGE_ID} className="story-stage" />
            <div className="story-setup relative">
              <Hero />
              <Story />
              <Steps />
              <DistroDock />
            </div>
            <Signature locale={locale} />
          </div>
          <Facts locale={locale} />
        </main>
        <Footer locale={locale} />
      </Floor>
    </LandingProvider>
  );
}

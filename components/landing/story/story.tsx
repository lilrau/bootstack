"use client";

import { CornerDownLeft } from "lucide-react";
import type { CSSProperties } from "react";
import { AppGlyph } from "@/components/brand-icon";
import { BuilderLink } from "../builder-link";
import { useCopy, useLanding, type LandingApp } from "../context";
import type { KeyPlace } from "../keyboard/layout";
import { SectionLink } from "../section-link";
import { layoutDeck } from "./deck";
import { Moment } from "./moment";
import { railsOf } from "./rails";
import { useStory } from "./use-story";

/** What happens to the keys after somebody picked them. */
export function Story() {
  const { story } = useCopy();
  const { apps, example } = useStory();
  const { apps: all } = useLanding();
  const rails = railsOf(apps);
  // The more keys, the smaller they are.
  const style = { "--pitch": apps.length > 40 ? "2.75rem" : "3.5rem" } as CSSProperties;
  return (
    <div className="story-steps" data-many={apps.length > 12 || undefined} style={style}>
      <Moment
        id="plan"
        title={story.plan.title}
        text={story.plan.text}
        note={
          example ? (
            <p data-clear className="mt-3 text-note">
              {story.example}{" "}
              <SectionLink href="#content" className="floor-link rounded-sm font-bold underline decoration-2 underline-offset-4">
                {story.choose}
              </SectionLink>
            </p>
          ) : null
        }
      >
        <PlanRails rails={rails} />
      </Moment>
      <Moment id="script" title={story.script.title} text={story.script.text} note={<p data-clear className="mt-3 text-note">{story.script.note}</p>}>
        <ScriptRails rails={rails} />
      </Moment>
      <Moment id="ready" title={story.ready.title} text={story.ready.text}>
        <FlatDeck apps={apps} />
      </Moment>
      <Moment id="enter" title={story.enter.title} text={story.enter.text(all.length)} note={story.enter.note ? <p data-clear className="mt-3 text-note">{story.enter.note}</p> : null}>
        <span className="key-button enter-key">
          <BuilderLink className="after:absolute after:inset-0 max-sm:whitespace-normal" />
          <CornerDownLeft aria-hidden className="size-[1.1em] stroke-[2.5]" />
        </span>
      </Moment>
    </div>
  );
}

type Rails = ReturnType<typeof railsOf>;

function Keycap({ app, style }: { app: LandingApp; style?: CSSProperties }) {
  return (
    <span data-key={app.source} className="keycap" style={style}>
      <AppGlyph id={app.id} name={app.name} />
      <span className="sr-only">{app.name}</span>
    </span>
  );
}

/** Where each app comes from, and what it is called there. */
function PlanRails({ rails }: { rails: Rails }) {
  const copy = useCopy();
  const { distro } = useLanding();
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {rails.map(({ source, parts, more }) => (
        <li key={source} className="rail">
          <h3 className="rail-name">{copy.sources[source](distro.name)}</h3>
          <ul className="flex flex-wrap gap-x-5 gap-y-1">
            {parts.flatMap(({ apps }) =>
              apps.map((app) => (
                <li key={app.id} className="flex min-w-0 items-center gap-2">
                  <Keycap app={app} />
                  {/* A script has an address, which says less than the name on the key. */}
                  <span className="rail-package min-w-0 truncate font-mono text-[15px] text-rail-soft">{source === "script" ? app.name : app.packages}</span>
                </li>
              )),
            )}
            {more > 0 ? <li className="flex items-center text-note">{copy.story.more(more)}</li> : null}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/** The same apps behind the start of the real commands. */
function ScriptRails({ rails }: { rails: Rails }) {
  const { story } = useCopy();
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {rails.map(({ source, parts, more }) => (
        <li key={source} className="rail rail-commands">
          {parts.map(({ command, apps }) => (
            <span key={command} className="contents">
              <code className="rail-command">{command}</code>
              {apps.map((app) => (
                <Keycap key={app.id} app={app} />
              ))}
            </span>
          ))}
          {more > 0 ? <span className="px-2 text-note">{story.more(more)}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** Fits a phone, where the whole keyboard has to be in sight. */
const NARROW = 11;

/** A keyboard with nothing but the picked apps. */
function FlatDeck({ apps }: { apps: readonly LandingApp[] }) {
  const { story } = useCopy();
  const widths = apps.map(() => 1);
  const [wide, narrow] = [layoutDeck(widths), layoutDeck(widths, NARROW)];
  const at = ({ column, row, width }: KeyPlace) => `${row + 1} / ${column + 1} / auto / span ${width}`;
  const plain = (deck: typeof wide, className: string) =>
    [...deck.plain, { ...deck.enter, legend: "enter" }].map((key) => (
      <span key={`${key.row}-${key.column}`} aria-hidden className={`keycap keycap-plain ${className}`} style={{ gridArea: at(key) }}>
        {key.legend === "enter" ? <CornerDownLeft className="fill-none! stroke-current" /> : key.legend}
      </span>
    ));
  return (
    <div className="deck" style={{ "--wide": wide.columns, "--narrow": narrow.columns, "--rows": wide.rows } as CSSProperties}>
      <div role="group" aria-label={story.ready.label(apps.length)} className="deck-keys">
        {apps.map((app, index) => {
          const [large, small] = [wide.keys[index], narrow.keys[index]];
          return large && small ? <Keycap key={app.id} app={app} style={{ "--at-wide": at(large), "--at-narrow": at(small) } as CSSProperties} /> : null;
        })}
        {plain(wide, "max-lg:hidden")}
        {plain(narrow, "lg:hidden")}
      </div>
    </div>
  );
}

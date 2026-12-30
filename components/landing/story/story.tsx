"use client";

import type { CSSProperties } from "react";
import { AppGlyph } from "@/components/brand-icon";
import { useCopy, useLanding, type LandingApp } from "../context";
import { SectionLink } from "../section-link";
import { Moment } from "./moment";
import { railsOf } from "./rails";
import { useStory } from "./use-story";

/** What happens to the keys after somebody picked them. */
export function Story() {
  const { story } = useCopy();
  const { apps, example } = useStory();
  const rails = railsOf(apps);
  // The more keys, the smaller they are.
  const style = { "--pitch": apps.length > 40 ? "2.75rem" : "3.5rem" } as CSSProperties;
  return (
    <div style={style}>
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
    </div>
  );
}

type Rails = ReturnType<typeof railsOf>;

function Keycap({ app }: { app: LandingApp }) {
  return (
    <span data-key={app.source} className="keycap">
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
                  <span className="min-w-0 truncate font-mono text-[15px] text-rail-soft">{source === "script" ? app.name : app.packages}</span>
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

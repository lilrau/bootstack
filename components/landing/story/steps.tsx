"use client";

import { useEffect, useState } from "react";
import { useCopy } from "../context";
import { SectionLink } from "../section-link";

const IDS = ["content", "plan", "script", "ready", "enter"] as const;

/** Where somebody is in the story, and the way to its other steps. */
export function Steps() {
  const { story } = useCopy();
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    // The first screen has no name of its own: `content` is all of it.
    const steps = [...document.querySelectorAll(".hero, .moment")];
    // The one that crosses the middle of the window.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) if (entry.isIntersecting) setCurrent(steps.indexOf(entry.target));
      },
      { rootMargin: "-50% 0px -50% 0px" },
    );
    for (const step of steps) observer.observe(step);
    return () => observer.disconnect();
  }, []);
  return (
    <nav aria-label={story.steps.label} className="steps">
      <div className="steps-place">
        <ol className="steps-case">
          {IDS.map((id, index) => (
            <li key={id}>
              <SectionLink href={`#${id}`} aria-current={index === current ? "step" : undefined} className="step">
                <span className="step-name">{story.steps.names[index]}</span>
              </SectionLink>
            </li>
          ))}
        </ol>
      </div>
    </nav>
  );
}

"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { LETTERS } from "./author";
import { layoutAuthor, LETTER } from "./story/author-layout";

/** A name on keys. They are typed once, when they come into view, and go down under a finger. */
export function NameBoard({ name }: { name: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setTyped(true);
        observer.disconnect();
      },
      { threshold: 0.6 },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const { letters, perch, width, depth } = layoutAuthor(name, 0);
  const at = ({ x, z }: { x: number; z: number }) => ({ gridColumn: (x + width / 2 + LETTER / 2) / LETTER, gridRow: (z + depth / 2 + LETTER / 2) / LETTER });
  return (
    <div ref={ref} aria-hidden data-typed={typed || undefined} className="name-board" style={{ "--columns": width / LETTER } as CSSProperties}>
      {letters.map((key, index) => (
        <span key={index} data-key={LETTERS[index % LETTERS.length]} className="name-key" style={{ ...at(key), "--i": index } as CSSProperties}>
          <span>{key.letter}</span>
        </span>
      ))}
      <span className="name-key name-perch" style={at(perch)}>
        <Penguin />
      </span>
    </div>
  );
}

/** The one of the scene, for those who do not see it. */
function Penguin() {
  return (
    <svg viewBox="0 0 100 130" className="name-penguin">
      <g fill="#ffb21a">
        <ellipse cx="34" cy="120" rx="17" ry="8" />
        <ellipse cx="66" cy="120" rx="17" ry="8" />
      </g>
      <g fill="#1c1c20">
        <ellipse cx="10" cy="76" rx="8" ry="25" transform="rotate(22 10 76)" />
        <ellipse cx="90" cy="76" rx="8" ry="25" transform="rotate(-22 90 76)" />
        <ellipse cx="50" cy="78" rx="38" ry="42" />
        <circle cx="50" cy="34" r="29" />
      </g>
      <g fill="#f6f4ef">
        <ellipse cx="50" cy="84" rx="27" ry="32" />
        <ellipse cx="39" cy="31" rx="9" ry="11" />
        <ellipse cx="61" cy="31" rx="9" ry="11" />
      </g>
      <g fill="#1c1c20">
        <ellipse cx="41" cy="33" rx="4" ry="5" />
        <ellipse cx="59" cy="33" rx="4" ry="5" />
      </g>
      <ellipse cx="50" cy="45" rx="12" ry="6" fill="#ffb21a" />
    </svg>
  );
}

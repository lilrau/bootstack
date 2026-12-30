"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

/** A name whose letters are keys. They are typed once, when they come into view, and give way under the pointer. */
export function TypedName({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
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
  const words = name.split(" ");
  return (
    <span ref={ref} data-typed={typed || undefined} className="typed-name">
      <span className="sr-only">{name}</span>
      {words.map((word, index) => {
        const before = words.slice(0, index).join(" ").length;
        return (
          <span key={word} aria-hidden className="typed-word">
            {[...word].map((letter, place) => (
              <span key={place} className="typed-letter" style={{ "--i": before + place } as CSSProperties}>
                <span>{letter}</span>
              </span>
            ))}
          </span>
        );
      })}
    </span>
  );
}

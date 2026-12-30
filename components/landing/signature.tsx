import type { CSSProperties } from "react";
import { COPY, type Locale } from "@/lib/copy";
import { AUTHOR } from "@/lib/site";
import { TypedName } from "./typed-name";

const LINKS = Object.entries(AUTHOR.links) as [keyof typeof AUTHOR.links, string][];

/** Who made this, right after the story ends. */
export function Signature({ locale }: { locale: Locale }) {
  const { by, text, contacts } = COPY[locale].signature;
  return (
    <section id="author" tabIndex={-1} aria-labelledby="author-title" className="signature">
      <h2 id="author-title">
        <span className="block text-lead">{by} </span>
        <TypedName name={AUTHOR.name} />
      </h2>
      <div className="signature-end">
        <ul className="contacts">
          {LINKS.map(([id, href], index) => (
            <li key={id} style={{ "--i": index } as CSSProperties}>
              <a href={href} className="contact">
                {contacts[id]}
              </a>
            </li>
          ))}
        </ul>
        <p className="max-w-[24ch] text-lead text-pretty">{text}</p>
      </div>
    </section>
  );
}

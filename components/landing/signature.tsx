import { COPY, type Locale } from "@/lib/copy";
import { AUTHOR } from "@/lib/site";
import { CONTACTS } from "./author";
import { NameBoard } from "./name-board";

/** Who made this: the last keyboard of the story, with a name on it. */
export function Signature({ locale }: { locale: Locale }) {
  const { by, text, contacts } = COPY[locale].signature;
  return (
    <section id="author" tabIndex={-1} aria-labelledby="author-title" className="moment signature">
      <div className="moment-inner">
        <div className="moment-copy">
          <h2 id="author-title" data-clear className="text-moment">
            {by} <span className="sr-only">{AUTHOR.name}</span>
          </h2>
          <p className="text-lead text-pretty">
            {text}
          </p>
        </div>
        <div className="moment-flat">
          <div className="name-case">
            <NameBoard name={AUTHOR.name} />
            <ul className="contacts">
              {CONTACTS.map(([id, href]) => (
                <li key={id}>
                  <a href={href} className="contact">
                    <span>{contacts[id]}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

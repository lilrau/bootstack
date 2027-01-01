import type { ReactNode } from "react";

interface MomentProps {
  id: string;
  title: string;
  text: string;
  /** Under the text. */
  note?: ReactNode;
  children: ReactNode;
}

/** One step of the story: a title, a phrase, and what they are about. */
export function Moment({ id, title, text, note, children }: MomentProps) {
  return (
    <section id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className="moment">
      <div className="moment-inner">
        <div className="moment-copy">
          <h2 id={`${id}-title`} data-clear className="text-moment text-balance">
            {title}
          </h2>
          <p data-clear className="mt-4 max-w-[46ch] text-lead text-pretty sm:mt-5">
            {text}
          </p>
          {note}
        </div>
        <div className="moment-flat">{children}</div>
      </div>
    </section>
  );
}

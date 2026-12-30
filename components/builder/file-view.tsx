"use client";

import { memo, useDeferredValue, useEffect, useMemo, useRef } from "react";
import type { FileId } from "@/lib/exports";
import { highlightJson, highlightMarkdown, highlightShell, type Token, type TokenKind } from "@/lib/highlight";

const COLORS: Record<TokenKind, string | undefined> = {
  text: undefined,
  comment: "text-code-comment",
  string: "text-code-string",
  keyword: "text-code-keyword",
  variable: "text-code-variable",
  command: "text-code-command",
};
const HIGHLIGHT: Record<FileId, (text: string) => Token[][]> = { script: highlightShell, json: highlightJson, readme: highlightMarkdown };
const CHUNK = 60;
const LINE = 18;

/** Unchanged chunks keep their DOM, so adding an app only touches a few lines. */
const Lines = memo(
  function Lines({ lines, first }: { lines: Token[][]; first: number; text: string }) {
    return (
      <div className="render-lazily" style={{ containIntrinsicSize: `auto ${lines.length * LINE}px` }}>
        {lines.map((tokens, index) => (
          <div key={index} className="flex">
            <span aria-hidden className="w-12 shrink-0 pr-4 text-right text-faint tabular-nums select-none">
              {first + index}
            </span>
            <code className="pr-6 whitespace-pre">
              {tokens.map((token, position) => (
                <span key={position} className={COLORS[token.kind]}>
                  {token.text}
                </span>
              ))}
              {"\n"}
            </code>
          </div>
        ))}
      </div>
    );
  },
  (previous, next) => previous.text === next.text && previous.first === next.first,
);

interface FileViewProps {
  id: FileId;
  name: string;
  content: string;
  /** Line to start from; a script opens at what it does, not at its helpers. */
  start: number;
}

export function FileView({ id, name, content, start }: FileViewProps) {
  const deferred = useDeferredValue(content);
  const container = useRef<HTMLPreElement>(null);
  const chunks = useMemo(() => {
    const lines = HIGHLIGHT[id](deferred.trimEnd());
    return Array.from({ length: Math.ceil(lines.length / CHUNK) }, (_, index) => {
      const part = lines.slice(index * CHUNK, (index + 1) * CHUNK);
      return { part, first: index * CHUNK + 1, text: part.map((line) => line.map((token) => token.text).join("")).join("\n") };
    });
  }, [deferred, id]);

  useEffect(() => {
    container.current?.scrollTo({ top: start * LINE });
    // Only when another file opens. Edits keep the place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  return (
    <pre
      ref={container}
      // Scrollable regions need to be reachable from the keyboard.
      tabIndex={0}
      aria-label={name}
      data-testid="file"
      className="scrollbar-thin min-h-0 flex-1 overflow-auto py-3 font-mono text-[11px] leading-[18px] text-soft -outline-offset-2"
    >
      <div className="w-max min-w-full">
        {chunks.map((chunk, index) => (
          <Lines key={index} lines={chunk.part} first={chunk.first} text={chunk.text} />
        ))}
      </div>
    </pre>
  );
}

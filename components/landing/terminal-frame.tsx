import type { CSSProperties } from "react";
import type { TerminalLine, TerminalSpan } from "@/lib/terminal";
import { cn } from "@/lib/utils";

/** Which way the lines of a box drawing character go. */
const ARMS: Record<string, string> = { "─": "lr", "│": "ud", "┬": "lrd", "┴": "lru", "├": "udr", "┤": "udl", "┼": "lrud", "┌": "rd", "┐": "ld", "└": "ru", "┘": "lu", "╭": "rd", "╮": "ld", "╰": "ru", "╯": "lu" };
const PLACE: Record<string, string> = { lr: "center / 100% 1px", ud: "center / 1px 100%", l: "left center / 50% 1px", r: "right center / 50% 1px", u: "center top / 1px 50%", d: "center bottom / 1px 50%" };

/**
 * Text of a terminal, drawn sharp at any size: squares and lines are shapes and
 * not characters, which web fonts mostly lack. `--columns` is there to size the
 * text by the width of the container.
 */
export function TerminalFrame({ lines, columns, label, className }: { lines: readonly TerminalLine[]; columns: number; label: string; className?: string }) {
  return (
    <pre role="img" aria-label={label} style={{ "--columns": columns, width: `${columns}ch` } as CSSProperties} className={cn("font-mono leading-[1.5] [text-rendering:geometricPrecision]", className)}>
      {lines.map((line, index) => (
        <span key={index} className="relative block h-[1lh]">
          {piecesOf(line).map((piece) => (
            <Piece key={piece.column} {...piece} />
          ))}
        </span>
      ))}
    </pre>
  );
}

interface PieceProps {
  text: string;
  column: number;
  span: TerminalSpan;
}

function piecesOf(line: TerminalLine): PieceProps[] {
  let column = 0;
  return line.flatMap((span) =>
    [...span.text.matchAll(/─+|■+|□+|[│┬┴├┤┼┌┐└┘╭╮╰╯]|[^\u0000-\u024f…]|[\u0000-\u024f…]+/gu)].flatMap(([text]) => {
      const piece = { text, column, span };
      column += [...text].length;
      return text.trim() || span.inverse ? [piece] : [];
    }),
  );
}

/** Placed by its column and not after the piece before it, so that no rounding bends a line that goes down. */
function Piece({ text, column, span }: PieceProps) {
  const [first = ""] = text;
  const arms = ARMS[first];
  const style: CSSProperties = { left: `${column}ch`, width: `${text.length}ch` };
  if (arms) style.background = (PLACE[arms] ? [arms] : [...arms]).map((arm) => `linear-gradient(var(--edge), var(--edge)) ${PLACE[arm] ?? ""} no-repeat`).join(", ");
  const square = first === "■" || first === "□";
  return (
    <span
      {...(span.source ? { "data-source": span.source } : {})}
      style={style}
      className={cn(
        "absolute inset-y-0 whitespace-pre",
        square && "flex items-center",
        /[^\u0000-\u024f…]/u.test(first) && "text-center",
        span.bold && "font-semibold",
        span.dim && "text-faint",
        span.source && "text-src-text",
        span.inverse && "bg-ink text-page",
      )}
    >
      {square
        ? Array.from(text, (_, index) => (
            <span key={index} className="w-[1ch]">
              <span className={cn("block aspect-square w-[0.88ch]", first === "□" ? "border border-edge" : span.source ? "bg-src" : "bg-current")} />
            </span>
          ))
        : arms
          ? null
          : text}
    </span>
  );
}

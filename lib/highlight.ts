export type TokenKind = "text" | "comment" | "string" | "keyword" | "variable" | "command";
export interface Token {
  kind: TokenKind;
  text: string;
}

const KEYWORDS = new Set("if then else elif fi for while until do done case esac in return exit local set trap".split(" "));

// Order matters: at each position the first alternative that matches wins.
const PATTERN =
  /(?<comment>(?<=^|\s)#.*$)|(?<string>'[^']*'|"(?:\\.|[^"\\])*")|(?<variable>\$(?:\{[^}]*\}|\w+|[@*#?$!-]))|(?<word>[A-Za-z_][\w.-]*)|(?<other>\s+|.)/g;

/** Colors a POSIX shell script, line by line. Only as smart as our generated scripts need. */
export function highlightShell(script: string): Token[][] {
  let heredoc: string | null = null;
  return script.split("\n").map((line) => {
    if (heredoc !== null) {
      if (line.trim() === heredoc) heredoc = null;
      return [{ kind: "string", text: line }];
    }
    const opening = /<<-?\s*(['"]?)([A-Z_]+)\1/.exec(line);
    if (opening) heredoc = opening[2] ?? null;

    const tokens: Token[] = [];
    // The first word of a line, or after `|`, `;`, `&&` and friends, is a command.
    let expectCommand = true;
    for (const match of line.matchAll(PATTERN)) {
      const { comment, string, variable, word } = match.groups ?? {};
      const text = match[0];
      let kind: TokenKind = "text";
      if (comment !== undefined) kind = "comment";
      else if (string !== undefined || variable !== undefined) {
        kind = string !== undefined ? "string" : "variable";
        expectCommand = false;
      }
      else if (word !== undefined) {
        const assignment = line[match.index + text.length] === "=";
        if (KEYWORDS.has(text)) kind = "keyword";
        else if (assignment) kind = "variable";
        else if (expectCommand) kind = "command";
        expectCommand = KEYWORDS.has(text) && !["in", "return", "exit", "for", "case"].includes(text);
      } else if (/[|;&({!]/.test(text)) expectCommand = true;
      else if (text.trim()) expectCommand = false;

      const last = tokens.at(-1);
      if (last?.kind === kind) last.text += text;
      else tokens.push({ kind, text });
    }
    return tokens;
  });
}

/** Colors JSON, line by line: keys apart from values. */
export function highlightJson(text: string): Token[][] {
  return text.split("\n").map((line) => {
    const tokens: Token[] = [];
    let end = 0;
    for (const match of line.matchAll(/"(?:\\.|[^"\\])*"(\s*:)?|\b(?:true|false|null|-?\d+(?:\.\d+)?)\b/g)) {
      if (match.index > end) tokens.push({ kind: "text", text: line.slice(end, match.index) });
      const colon = match[1] ?? "";
      tokens.push({ kind: colon ? "command" : match[0].startsWith('"') ? "string" : "keyword", text: match[0].slice(0, match[0].length - colon.length) });
      if (colon) tokens.push({ kind: "text", text: colon });
      end = match.index + match[0].length;
    }
    if (end < line.length) tokens.push({ kind: "text", text: line.slice(end) });
    return tokens;
  });
}

/** Colors the structure of a Markdown file and leaves its words alone. */
export function highlightMarkdown(text: string): Token[][] {
  let fenced = false;
  return text.split("\n").map((line) => {
    if (line.startsWith("```")) {
      fenced = !fenced;
      return [{ kind: "comment", text: line }];
    }
    if (fenced) return [{ kind: "string", text: line }];
    if (line.startsWith("#")) return [{ kind: "command", text: line }];
    return line
      .split(/(`[^`]*`|\]\([^)]*\))/)
      .filter(Boolean)
      .map((part): Token => ({ kind: part.startsWith("`") ? "string" : part.startsWith("](") ? "comment" : "text", text: part }));
  });
}

/** Line where the script's own steps start, after the shared helper functions. */
export function firstStepLine(script: string): number {
  return Math.max(script.split("\n").findIndex((line) => line.startsWith("main() {")), 0);
}

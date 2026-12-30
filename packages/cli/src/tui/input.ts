/** One line of editable text. */
export interface TextInput {
  value: string;
  /** Index into `value`, always between two characters. */
  cursor: number;
}

export const textInput = (value = ""): TextInput => ({ value, cursor: value.length });

const segmenter = new Intl.Segmenter();
const before = ({ value, cursor }: TextInput): number => cursor - ([...segmenter.segment(value.slice(0, cursor))].at(-1)?.segment.length ?? 0);
const after = ({ value, cursor }: TextInput): number => cursor + ([...segmenter.segment(value.slice(cursor))][0]?.segment.length ?? 0);
const wordBefore = ({ value, cursor }: TextInput): number => /[^\s/]*[\s/]*$/.exec(value.slice(0, cursor))?.index ?? 0;
const wordAfter = ({ value, cursor }: TextInput): number => cursor + (/^[\s/]*[^\s/]*/.exec(value.slice(cursor))?.[0].length ?? 0);

const cut = ({ value }: TextInput, from: number, to: number): TextInput => ({ value: value.slice(0, from) + value.slice(to), cursor: from });

export function insertText({ value, cursor }: TextInput, text: string): TextInput {
  // A pasted line usually ends in a line break, and these fields only have one line.
  const clean = text.replace(/[\r\n\t]+/g, " ").replace(/\p{Cc}/gu, "");
  const added = clean.length > 1 ? clean.trim() : clean;
  return { value: value.slice(0, cursor) + added + value.slice(cursor), cursor: cursor + added.length };
}

/** Edits like a shell prompt does. Returns null for keys that mean something else. */
export function editInput(input: TextInput, key: string, text: string): TextInput | null {
  if (text !== "") return insertText(input, text);
  const { value, cursor } = input;
  switch (key) {
    case "left":
    case "ctrl+b":
      return { value, cursor: before(input) };
    case "right":
    case "ctrl+f":
      return { value, cursor: after(input) };
    case "home":
    case "ctrl+a":
      return { value, cursor: 0 };
    case "end":
    case "ctrl+e":
      return { value, cursor: value.length };
    case "ctrl+left":
    case "alt+left":
    case "alt+b":
      return { value, cursor: wordBefore(input) };
    case "ctrl+right":
    case "alt+right":
    case "alt+f":
      return { value, cursor: wordAfter(input) };
    case "backspace":
      return cut(input, before(input), cursor);
    case "delete":
    case "ctrl+d":
      return cut(input, cursor, after(input));
    case "ctrl+w":
    case "alt+backspace":
    case "ctrl+backspace":
      return cut(input, wordBefore(input), cursor);
    case "alt+d":
      return cut(input, cursor, wordAfter(input));
    case "ctrl+u":
      return cut(input, 0, cursor);
    case "ctrl+k":
      return cut(input, cursor, value.length);
    default:
      return null;
  }
}

/** What the terminal sends, once decoded. */
export type Input =
  /** `key` is a name like "ctrl+r", "up" or "a"; `text` is what it types, if anything. */
  | { type: "key"; key: string; text: string }
  | { type: "paste"; text: string }
  /** The terminal answering a question, without the escape codes around it. */
  | { type: "reply"; text: string };

const ESC = "\u001b";
const PASTE_END = `${ESC}[201~`;

const LETTERS: Record<string, string> = { A: "up", B: "down", C: "right", D: "left", H: "home", F: "end", P: "f1", Q: "f2", R: "f3", S: "f4" };
const NUMBERS: Record<number, string> = {
  1: "home",
  2: "insert",
  3: "delete",
  4: "end",
  5: "pageup",
  6: "pagedown",
  7: "home",
  8: "end",
};
const CONTROLS: Record<number, string> = { 8: "backspace", 9: "tab", 10: "enter", 13: "enter", 27: "escape", 32: "space", 127: "backspace" };
/** Kitty gives keys of the number pad their own codes. */
const KEYPAD: readonly string[] = [
  ..."0123456789./*-+",
  "enter",
  "=",
  ",",
  "left",
  "right",
  "up",
  "down",
  "pageup",
  "pagedown",
  "home",
  "end",
  "insert",
  "delete",
];
const KEYPAD_START = 57399;

const typed = (text: string): Input => ({ type: "key", key: text === " " ? "space" : text, text });

function named(name: string, modifiers = 1): Input {
  const bits = modifiers - 1;
  const plain = name.length === 1;
  const prefix = `${bits & 4 ? "ctrl+" : ""}${bits & 2 ? "alt+" : ""}`;
  if (plain && prefix === "") return typed(bits & 1 ? name.toUpperCase() : name);
  if (name === "space" && prefix === "") return typed(" ");
  return { type: "key", key: `${prefix}${bits & 1 && !plain ? "shift+" : ""}${name}`, text: "" };
}

/** A key reported by its code point, by Kitty (`CSI … u`) or xterm (`CSI 27 ; … ~`). */
function fromCode(code: number, modifiers: number): Input[] {
  const control = CONTROLS[code];
  if (control) return [named(control, modifiers)];
  const keypad = KEYPAD[code - KEYPAD_START];
  if (keypad) return [named(keypad, modifiers)];
  // The rest of the private range is media keys and lone modifiers.
  if (code < 32 || code > 0x10ffff || (code >= 57344 && code <= 63743)) return [];
  return [named(String.fromCodePoint(code), modifiers)];
}

function fromSequence(parameters: string, final: string): Input[] {
  const [first = "", second = "", third = ""] = parameters.split(";");
  const number = Number.parseInt(first, 10);
  const [modifiers = 1, event = 1] = second.split(":").map((part) => Number.parseInt(part, 10) || 1);
  // Lock keys are reported as modifiers too, and mean nothing here.
  const held = ((modifiers - 1) & 7) + 1;
  if (event === 3) return [];
  if (final === "u") return fromCode(number, held);
  if (final === "~") {
    if (number === 27 && third !== "") return fromCode(Number.parseInt(third, 10), held);
    const name = NUMBERS[number];
    return name ? [named(name, held)] : [];
  }
  if (final === "Z") return [named("tab", 2)];
  const name = LETTERS[final];
  return name ? [named(name, held)] : [];
}

function fromCharacter(char: string): Input[] {
  const code = char.codePointAt(0) ?? 0;
  if (code === 0) return [named("space", 5)];
  const control = CONTROLS[code];
  if (control) return [named(control)];
  if (code < 32) return [named(String.fromCharCode(code + (code < 27 ? 96 : 64)), 5)];
  return code >= 128 && code < 160 ? [] : [typed(char)];
}

interface Decoder {
  /** Takes whatever arrived and returns the keys that are complete. */
  feed: (chunk: string) => Input[];
  /** Whether it waits for the rest of something. A lone Escape looks like the start of a sequence. */
  waiting: () => "no" | "sequence" | "paste";
  /** Gives up waiting. */
  flush: () => Input[];
}

export function createDecoder(): Decoder {
  let buffer = "";
  let pasting = false;

  /** Reads one key from the buffer, or returns null when it is incomplete. */
  const next = (): Input[] | null => {
    if (pasting) {
      const end = buffer.indexOf(PASTE_END);
      if (end === -1) return null;
      const text = buffer.slice(0, end);
      buffer = buffer.slice(end + PASTE_END.length);
      pasting = false;
      return [{ type: "paste", text }];
    }
    const take = (length: number) => {
      const text = buffer.slice(0, length);
      buffer = buffer.slice(length);
      return text;
    };
    if (!buffer.startsWith(ESC)) return fromCharacter(take(String.fromCodePoint(buffer.codePointAt(0) ?? 0).length));
    const kind = buffer[1];
    if (kind === undefined) return null;
    if (kind === "[") {
      // The Linux console writes F1 to F5 as `ESC [ [ A` to `ESC [ [ E`.
      if (buffer[2] === "[") {
        if (buffer.length < 4) return null;
        const final = take(4).charCodeAt(3) - 64;
        return final >= 1 && final <= 5 ? [named(`f${final}`)] : [];
      }
      const match = /^\u001b\[([0-?]*)[ -/]*([@-~])/.exec(buffer);
      if (!match) {
        if (/^\u001b\[[0-?]*[ -/]*$/.test(buffer)) return null;
        take(2);
        return [];
      }
      take(match[0].length);
      if (match[1] === "200" && match[2] === "~") {
        pasting = true;
        return [];
      }
      // With one of these in front it is a report, like where the mouse is, and never a key.
      if (/^[<=>?]/.test(match[1] ?? "")) return [];
      return fromSequence(match[1] ?? "", match[2] ?? "");
    }
    if (kind === "O") {
      const final = buffer[2];
      if (final === undefined) return null;
      take(3);
      const name = final === "M" ? "enter" : LETTERS[final];
      return name ? [named(name)] : [];
    }
    if (kind === "]" || kind === "P" || kind === "_" || kind === "^") {
      const end = /\u0007|\u001b\\/.exec(buffer.slice(2));
      if (!end) return null;
      const text = take(2 + end.index + end[0].length).slice(2, 2 + end.index);
      return [{ type: "reply", text }];
    }
    if (kind === ESC) {
      // Some terminals send Alt with an arrow as an Escape in front of it.
      const meta = buffer[2] === "[" || buffer[2] === "O";
      take(1);
      return meta ? [] : [named("escape")];
    }
    take(1);
    const [key] = fromCharacter(take(String.fromCodePoint(buffer.codePointAt(0) ?? 0).length));
    return key?.type === "key" ? [{ type: "key", key: key.key.startsWith("ctrl+") ? `ctrl+alt+${key.key.slice(5)}` : `alt+${key.key}`, text: "" }] : [];
  };

  const drain = (): Input[] => {
    const inputs: Input[] = [];
    while (buffer !== "") {
      const input = next();
      if (input === null) break;
      inputs.push(...input);
    }
    return inputs;
  };

  return {
    feed(chunk) {
      buffer += chunk;
      return drain();
    },
    waiting: () => (pasting ? "paste" : buffer === "" ? "no" : "sequence"),
    flush() {
      const rest = buffer;
      buffer = "";
      if (pasting) {
        pasting = false;
        return rest === "" ? [] : [{ type: "paste", text: rest }];
      }
      if (rest === ESC) return [named("escape")];
      if (rest === `${ESC}[` || rest === `${ESC}O`) return [{ type: "key", key: `alt+${rest.slice(1)}`, text: "" }];
      return [];
    },
  };
}

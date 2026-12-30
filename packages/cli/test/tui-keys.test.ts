import { describe, expect, it } from "vitest";
import { createDecoder, type Input } from "../src/tui/keys";
import { backgroundFrom, clipboardSequence, diffFrame } from "../src/tui/terminal";

const names = (inputs: readonly Input[]) => inputs.map((input) => (input.type === "key" ? input.key : `${input.type}:${input.text}`));
const decode = (text: string) => {
  const decoder = createDecoder();
  return names([...decoder.feed(text), ...decoder.flush()]);
};

describe("keys", () => {
  it.each([
    ["letters", "aZ?/+", ["a", "Z", "?", "/", "+"]],
    ["characters outside ASCII", "ñ日🙂", ["ñ", "日", "🙂"]],
    ["control keys", "\r\n\t \u007f\u0008\u0003\u0012\u001a\u0000", ["enter", "enter", "tab", "space", "backspace", "backspace", "ctrl+c", "ctrl+r", "ctrl+z", "ctrl+space"]],
    ["arrows", "\u001b[A\u001b[B\u001b[C\u001b[D", ["up", "down", "right", "left"]],
    ["arrows of the application mode", "\u001bOA\u001bOB\u001bOC\u001bOD", ["up", "down", "right", "left"]],
    ["home and end, in every dialect", "\u001b[H\u001b[F\u001bOH\u001bOF\u001b[1~\u001b[4~\u001b[7~\u001b[8~", ["home", "end", "home", "end", "home", "end", "home", "end"]],
    ["the block above the arrows", "\u001b[2~\u001b[3~\u001b[5~\u001b[6~", ["insert", "delete", "pageup", "pagedown"]],
    ["F1, in every dialect", "\u001bOP\u001b[[A\u001b[P", ["f1", "f1", "f1"]],
    ["modifiers", "\u001b[1;5C\u001b[1;3D\u001b[1;2A\u001b[1;6B\u001b[3;5~\u001b[Z", ["ctrl+right", "alt+left", "shift+up", "ctrl+shift+down", "ctrl+delete", "shift+tab"]],
    ["Alt as a prefix", "\u001bb\u001bf\u001b\u007f\u001b\u0004", ["alt+b", "alt+f", "alt+backspace", "ctrl+alt+d"]],
    ["the Kitty protocol", "\u001b[27u\u001b[99;5u\u001b[114;5u\u001b[13u\u001b[32u\u001b[97;2u\u001b[9;2u", ["escape", "ctrl+c", "ctrl+r", "enter", "space", "A", "shift+tab"]],
    ["the number pad of Kitty", "\u001b[57400u\u001b[57413u\u001b[57414u\u001b[57419u", ["1", "+", "enter", "up"]],
    ["Enter of the number pad in the application mode", "\u001bOM", ["enter"]],
    ["Kitty with Num Lock on", "\u001b[106;129u\u001b[1;129B", ["j", "down"]],
    ["the xterm encoding of keys", "\u001b[27;5;13~\u001b[27;5;99~", ["ctrl+enter", "ctrl+c"]],
  ])("understands %s", (_, text, expected) => {
    expect(decode(text)).toEqual(expected);
  });

  it("types only what a key prints", () => {
    const decoder = createDecoder();
    expect(decoder.feed("a \u0001\u001bx")).toEqual([
      { type: "key", key: "a", text: "a" },
      { type: "key", key: "space", text: " " },
      { type: "key", key: "ctrl+a", text: "" },
      { type: "key", key: "alt+x", text: "" },
    ]);
  });

  it("ignores released keys, lone modifiers, mouse reports and unknown sequences", () => {
    expect(decode("\u001b[97;1:3u\u001b[57441u\u001b[<0;3;4M\u001b[99;99;99z\u001b[15~\u001b[?1;2c\u0085")).toEqual([]);
  });

  it("waits for the rest of a sequence that arrives in pieces", () => {
    for (const sequence of ["\u001b[A", "\u001bOH", "\u001b[1;5C", "\u001b[6~", "\u001b[[A", "\u001b[99;5u"]) {
      const whole = decode(sequence);
      for (let cut = 1; cut < sequence.length; cut += 1) {
        const decoder = createDecoder();
        expect(decoder.feed(sequence.slice(0, cut))).toEqual([]);
        expect(decoder.waiting()).toBe("sequence");
        expect(names(decoder.feed(sequence.slice(cut)))).toEqual(whole);
        expect(decoder.waiting()).toBe("no");
      }
    }
  });

  it("takes a lone Escape for the key once nothing follows", () => {
    const decoder = createDecoder();
    expect(decoder.feed("\u001b")).toEqual([]);
    expect(names(decoder.flush())).toEqual(["escape"]);
    expect(names(decoder.feed("\u001b\u001b"))).toEqual(["escape"]);
    expect(names(decoder.flush())).toEqual(["escape"]);
    expect(decode("\u001b[")).toEqual(["alt+["]);
  });

  it("reads a paste as text, even in pieces and with keys in it", () => {
    const decoder = createDecoder();
    expect(names(decoder.feed("x\u001b[200~q\u0003\u001b[A"))).toEqual(["x"]);
    expect(decoder.waiting()).toBe("paste");
    expect(decoder.feed(" more\u001b[20")).toEqual([]);
    expect(names(decoder.feed("1~y"))).toEqual(["paste:q\u0003\u001b[A more", "y"]);
    // A terminal that never ends the paste must not swallow keys for good.
    decoder.feed("\u001b[200~half");
    expect(names(decoder.flush())).toEqual(["paste:half"]);
    expect(names(decoder.feed("q"))).toEqual(["q"]);
  });

  it("keeps answers of the terminal apart from keys", () => {
    expect(decode("j\u001b]11;rgb:1e1e/1e1e/2e2e\u001b\\k\u001b]11;rgb:ff/ff/ff\u0007")).toEqual(["j", "reply:11;rgb:1e1e/1e1e/2e2e", "k", "reply:11;rgb:ff/ff/ff"]);
    expect(backgroundFrom("11;rgb:1e1e/1e1e/2e2e")).toBe("dark");
    expect(backgroundFrom("11;rgb:ff/ff/f0")).toBe("light");
    expect(backgroundFrom("11;?")).toBeUndefined();
    expect(backgroundFrom("10;rgb:ff/ff/ff")).toBeUndefined();
  });

  it("survives any bytes in any pieces", () => {
    const alphabet = ["\u001b", "[", "O", "]", "\\", "~", "u", ";", "2", "0", "1", "A", "x", "\u0007", "\u0000", "é", "🙂", "P", "?"];
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % below;
    };
    for (let round = 0; round < 500; round += 1) {
      const decoder = createDecoder();
      for (let piece = 0; piece < 6; piece += 1) decoder.feed(Array.from({ length: random(8) }, () => alphabet[random(alphabet.length)]).join(""));
      decoder.flush();
      expect(decoder.waiting()).toBe("no");
      expect(names(decoder.feed("q"))).toEqual(["q"]);
    }
  });
});

describe("writing to the terminal", () => {
  it("writes only the lines that changed, all at once", () => {
    const first = diffFrame(null, ["one", "two", "12345"], 5);
    expect(first).toBe("\u001b[?2026h\u001b[H\u001b[2J\u001b[1;1Hone\u001b[K\u001b[2;1Htwo\u001b[K\u001b[3;1H12345\u001b[?2026l");
    expect(diffFrame(["one", "two"], ["one", "2"], 5)).toBe("\u001b[?2026h\u001b[2;1H2\u001b[K\u001b[?2026l");
    expect(diffFrame(["one"], ["one"], 5)).toBe("");
  });

  it("copies text of any language", () => {
    expect(clipboardSequence("olá")).toBe(`\u001b]52;c;${Buffer.from("olá").toString("base64")}\u0007`);
  });
});

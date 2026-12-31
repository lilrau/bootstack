/** A key of the keyboard at the end, in widths of a normal key. `x` and `z` are its middle, seen from the middle of all keys. */
export interface AuthorKey {
  x: number;
  z: number;
  /** In its own size, before it is made larger. */
  width: number;
}

export interface AuthorBoard {
  width: number;
  depth: number;
  letters: (AuthorKey & { letter: string })[];
  /** What is left of the first line. The penguin rests there. */
  perch: AuthorKey;
  contacts: AuthorKey[];
}

/** How much larger than a normal key the letters are, and the contacts. */
export const LETTER = 2;
export const CONTACT = 1.25;
/** In their own size. The first contact takes what is left. */
const OTHERS = 1.65;

/** A keyboard for one name, in capitals like on any keyboard: a line per word, and the contacts where others have a space bar. */
export function layoutAuthor(name: string, contacts: number): AuthorBoard {
  const words = name.split(" ");
  const columns = Math.max(...words.map((word) => word.length), (words[0]?.length ?? 0) + 1);
  const [width, depth] = [columns * LETTER, words.length * LETTER + CONTACT];
  const at = (column: number, row: number) => ({ x: (column + 0.5) * LETTER - width / 2, z: (row + 0.5) * LETTER - depth / 2, width: 1 });
  const first = width / CONTACT - (contacts - 1) * OTHERS;
  let left = -width / 2;
  return {
    width,
    depth,
    letters: words.flatMap((word, row) => [...word.toUpperCase()].map((letter, column) => ({ letter, ...at(column, row) }))),
    perch: at(words[0]?.length ?? 0, 0),
    contacts: Array.from({ length: contacts }, (_, index) => {
      const own = index === 0 ? first : OTHERS;
      left += own * CONTACT;
      return { x: left - (own * CONTACT) / 2, z: depth / 2 - CONTACT / 2, width: own };
    }),
  };
}

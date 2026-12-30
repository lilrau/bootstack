const FUNCTION_START = /^([a-z_]+)\(\) \{/;

interface Block {
  text: string;
  /** Set when the block is a function definition. */
  name?: string;
}

/** Splits shell source into top-level functions (with their comments) and everything else. */
function splitBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  let pending: string[] = [];
  const flush = () => {
    if (pending.some((line) => line.trim() !== "")) blocks.push({ text: pending.join("\n").trim() });
    pending = [];
  };
  const lines = source.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const name = FUNCTION_START.exec(line)?.[1];
    if (name === undefined) {
      pending.push(line);
      continue;
    }
    const comments: string[] = [];
    while (pending.at(-1)?.startsWith("#")) comments.unshift(pending.pop() ?? "");
    flush();
    const body = [line];
    if (!line.endsWith("}")) {
      do {
        index += 1;
        body.push(lines[index] ?? "}");
      } while (lines[index] !== undefined && lines[index] !== "}");
    }
    blocks.push({ name, text: [...comments, ...body].join("\n") });
  }
  flush();
  return blocks;
}

const withoutComments = (text: string) => text.replace(/^\s*#.*$/gm, "");

/** Drops runtime functions that `entry` can never reach. */
export function pruneFunctions(source: string, entry: string): string {
  const blocks = splitBlocks(source);
  const names = new Set(blocks.flatMap((block) => block.name ?? []));
  const reached = new Set<string>();
  const queue = [entry, ...blocks.filter((block) => block.name === undefined).map((block) => block.text)];
  for (let text = queue.pop(); text !== undefined; text = queue.pop()) {
    for (const token of withoutComments(text).match(/[a-z_]+/g) ?? []) {
      if (!names.has(token) || reached.has(token)) continue;
      reached.add(token);
      queue.push(...blocks.filter((block) => block.name === token).map((block) => block.text));
    }
  }
  return blocks
    .filter((block) => block.name === undefined || reached.has(block.name))
    .map((block) => block.text)
    .join("\n\n");
}

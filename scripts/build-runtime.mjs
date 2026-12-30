#!/usr/bin/env node
// Turns runtime.sh into a TypeScript module, so the same text loads in the
// browser and in Node without file access. `--check` fails if it is stale.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = new URL("../packages/core/src/script/runtime.sh", import.meta.url);
const target = new URL("../packages/core/src/script/runtime.generated.ts", import.meta.url);

const sections = {};
let current = null;
for (const line of readFileSync(source, "utf8").split("\n")) {
  const marker = /^#: ([a-z-]+)$/.exec(line);
  if (marker) {
    current = marker[1];
    sections[current] = [];
  } else if (current) sections[current].push(line);
}

const entries = Object.entries(sections).map(([name, lines]) => `  ${JSON.stringify(name)}: ${JSON.stringify(lines.join("\n").trim())},`);
const output = `// Generated from runtime.sh by scripts/build-runtime.mjs. Do not edit.
export const RUNTIME = {
${entries.join("\n")}
} as const;

export type RuntimeSection = keyof typeof RUNTIME;
`;

if (process.argv.includes("--check")) {
  let existing = "";
  try {
    existing = readFileSync(target, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (existing !== output) {
    console.error("runtime.generated.ts is stale. Run: node scripts/build-runtime.mjs");
    process.exit(1);
  }
} else {
  writeFileSync(target, output);
  console.log(`Wrote ${fileURLToPath(target)} (${entries.length} sections)`);
}

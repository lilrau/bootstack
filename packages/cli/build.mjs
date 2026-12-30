#!/usr/bin/env node
// Bundles the CLI and the core into one dependency-free file, and publishes the
// same file with the web app at /cli/bootstack.mjs.
import { chmodSync, copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const { version } = JSON.parse(readFileSync(here("package.json"), "utf8"));
const outfile = here("dist/bootstack.mjs");

await build({
  entryPoints: [here("src/main.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node18",
  banner: { js: "#!/usr/bin/env node" },
  define: { BOOTSTACK_VERSION: JSON.stringify(version) },
  legalComments: "none",
  logLevel: "warning",
});
chmodSync(outfile, 0o755);

const published = here("../../public/cli/bootstack.mjs");
mkdirSync(here("../../public/cli"), { recursive: true });
copyFileSync(outfile, published);

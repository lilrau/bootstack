import { execFileSync, spawnSync } from "node:child_process";
import type { TestProject } from "vitest/node";

const BUILD = ["packages/cli/build.mjs"];

/** The CLI tests run the bundle as users do, so it has to match the sources, also when they change in watch mode. */
export default function setup({ vite }: TestProject) {
  execFileSync(process.execPath, BUILD, { stdio: "inherit" });
  vite.watcher.on("change", (file) => {
    // A build that fails says why, and the next change gets another try.
    if (/\/packages\/(cli|core)\/src\//.test(file)) spawnSync(process.execPath, BUILD, { stdio: "inherit" });
  });
}

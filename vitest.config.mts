import { readdirSync } from "node:fs";
import { defineConfig } from "vitest/config";

const CLI_TESTS = "packages/cli/test";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "tests/unit/**/*.test.ts"],
    globalSetup: "tests/build-cli.ts",
    // Tests that start the bundle do not import it, so watch mode has to be told.
    watchTriggerPatterns: [
      {
        pattern: /\/packages\/cli\/dist\/bootstack\.mjs$/,
        testsToRun: () => readdirSync(CLI_TESTS).filter((file) => file.endsWith(".test.ts")).map((file) => `${CLI_TESTS}/${file}`),
      },
    ],
    // The CLI and script tests start real processes.
    testTimeout: 60_000,
  },
});

import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { CliError, EXIT } from "./output";

/** Writes a file the user asked for. Replacing one needs their word. */
export function writeOutput(path: string, content: string, options: { force: boolean; executable?: boolean }): void {
  if (existsSync(path) && !options.force) {
    throw new CliError(`${path} already exists`, EXIT.failed, ["Pass --force to replace it"]);
  }
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    if (options.executable) chmodSync(path, 0o755);
  } catch (error) {
    throw new CliError(`Could not write ${path}`, EXIT.failed, [error instanceof Error ? error.message : String(error)]);
  }
}

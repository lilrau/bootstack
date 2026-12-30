import { generateScript, scriptFilename, type Plan } from "@bootstack/core";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { EXIT } from "./output";

export interface ReportEntry {
  /** `planned` in a dry run, otherwise `installed`, `present` or `failed`. */
  status: string;
  /** Source type, package manager, `setup` for steps, `repository` or `prerequisite`. */
  source: string;
  package: string;
  detail?: string;
}

export interface ScriptRun {
  exitCode: number;
  results: ReportEntry[];
}

function readReport(path: string): ReportEntry[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [status = "", source = "", name = "", detail = ""] = line.split("\t");
      return { status, source, package: name, ...(detail ? { detail } : {}) };
    });
}

interface Ended {
  exitCode: number;
  /** What this process was asked to end with while the script ran. */
  asked: NodeJS.Signals | null;
}

/** Attached to this terminal, so sudo and AUR prompts work as usual. */
function spawnScript(path: string, args: readonly string[], stdoutToStderr: boolean): Promise<Ended> {
  return new Promise((resolve, reject) => {
    let asked: NodeJS.Signals | null = null;
    // Ctrl+C reaches the script too. It reports and exits on its own; we only wait for it.
    const ignore = () => undefined;
    // These may be meant for this process alone, and the script would go on without it.
    const pass = (signal: NodeJS.Signals) => {
      asked = signal;
      child.kill(signal);
    };
    const settle = () => {
      process.off("SIGINT", ignore);
      process.off("SIGTERM", pass);
      process.off("SIGHUP", pass);
    };
    const child = spawn("sh", [path, ...args], { stdio: ["inherit", stdoutToStderr ? process.stderr : "inherit", "inherit"] });
    process.on("SIGINT", ignore);
    process.on("SIGTERM", pass);
    process.on("SIGHUP", pass);
    child.on("error", (error) => {
      settle();
      reject(error);
    });
    child.on("close", (code, signal) => {
      settle();
      resolve({ exitCode: code ?? (signal === "SIGINT" ? EXIT.cancelled : EXIT.failed), asked });
    });
  });
}

/**
 * Generates the script of a plan, runs it here and reads back what it did. It is
 * the same script the web app offers, so `apply` can never do anything else.
 */
export async function runPlan(plan: Plan, args: readonly string[], options: { stdoutToStderr?: boolean } = {}): Promise<ScriptRun> {
  const directory = mkdtempSync(join(tmpdir(), "bootstack-apply-"));
  let asked: NodeJS.Signals | null = null;
  try {
    const script = join(directory, scriptFilename(plan));
    const report = join(directory, "report.tsv");
    writeFileSync(script, generateScript(plan), { mode: 0o700 });
    const ended = await spawnScript(script, ["--report", report, ...args], options.stdoutToStderr ?? false);
    asked = ended.asked;
    return { exitCode: ended.exitCode, results: readReport(report) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
    // The script is done and its folder is gone, so now this process ends the way it was asked to.
    if (asked) process.kill(process.pid, asked);
  }
}

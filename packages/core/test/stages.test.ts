import { describe, it } from "vitest";
import { createPlan, createProfile, DISTRO_IDS, generateScript, type Action, type DistroId, type Plan } from "../src";
import { setupsFor } from "./setups";
import { Machine } from "./tools";

interface ShownStage {
  title: string;
  position: string;
  actions: Action[];
}

/** What a dry run says it would do, stage by stage. */
function readDryRun(output: string, machine: Machine): ShownStage[] {
  const stages: ShownStage[] = [];
  const text = output.replaceAll(machine.home, "$HOME").replaceAll(Machine.USER, "$USER");
  for (const line of text.split("\n")) {
    const heading = /^■ (.+) (\d+\/\d+)$/.exec(line);
    const written = /^ {4}\[dry-run\] write (\S+)$/.exec(line);
    const command = /^ {4}\[dry-run\] (.+)$/.exec(line);
    const content = /^ {14}\| (.*)$/.exec(line);
    const last = stages.at(-1)?.actions.at(-1);
    if (heading?.[1] && heading[2]) stages.push({ title: heading[1], position: heading[2], actions: [] });
    else if (written?.[1]) stages.at(-1)?.actions.push({ type: "write", path: written[1], content: "" });
    else if (command?.[1]) stages.at(-1)?.actions.push({ type: "run", command: command[1] });
    else if (content && last?.type === "write") last.content += `${last.content && "\n"}${content[1]}`;
  }
  return stages;
}

const plannedStages = (plan: Plan): ShownStage[] =>
  plan.stages.map((stage, index) => ({
    title: stage.title,
    position: `${index + 1}/${plan.stages.length}`,
    actions: stage.tasks.flatMap((task) => [...task.actions]),
  }));

/**
 * The promise behind the plan view: the script does what the plan shows, in the
 * same order. The machine has the basic tools of its distro and nothing else,
 * and os-release has no codename, so placeholders in the plan (CODENAME, VERSION,
 * amd64) are what the script falls back to by itself. $HOME and $USER are the
 * only values translated here.
 */
describe.concurrent("the script does what the plan shows", () => {
  it.for(DISTRO_IDS)("on %s", { timeout: 600_000 }, async (distro: DistroId, { expect }) => {
    const results = await Promise.all(
      Object.entries(setupsFor(distro)).map(async ([name, setup]) => {
        const plan = createPlan(createProfile(setup));
        const machine = new Machine({ distro });
        try {
          machine.write("/etc/os-release", `ID=${distro}\nPRETTY_NAME=Test\n`);
          const result = await machine.run(generateScript(plan), ["--dry-run"]);
          return { name, plan, result, shown: readDryRun(result.stdout, machine) };
        } finally {
          machine.remove();
        }
      }),
    );
    expect(results.filter(({ shown }) => shown.length > 1).length).toBeGreaterThan(40);
    for (const { name, plan, result, shown } of results) {
      // Nothing to install and nothing to do: the script only says so.
      if (plan.stages.length === 1) continue;
      expect.soft(shown, name).toEqual(plannedStages(plan));
      expect.soft(result.status, `${name}: ${result.stderr}`).toBe(0);
    }
  });
});

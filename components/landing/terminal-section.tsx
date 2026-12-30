import { CopyButton } from "@/components/ui/copy-button";
import { SITE } from "@/lib/site";
import { terminalFrame } from "@/lib/terminal";
import { Section } from "./section";
import { TerminalFrame } from "./terminal-frame";
import { TerminalTabs } from "./terminal-tabs";

const COMMAND = `curl -fsSLO ${SITE.url}/cli/bootstack.mjs && node bootstack.mjs`;

const VIEWS = [
  { id: "catalog", name: "Build", detail: "The whole catalog and your stacks, one key away" },
  { id: "plan", name: "Read the plan", detail: "Every stage and command, before anything runs" },
  { id: "machine", name: "Compare", detail: "What this machine has, lacks and could add to the setup" },
] as const;

/** Columns of the frames for large, medium and small screens. */
const WIDE = 140;
const MEDIUM = 100;
const NARROW = 60;
const label = (view: string) => `The terminal app: ${view.toLowerCase()}`;

export function TerminalSection() {
  return (
    <Section
      id="terminal"
      title="All of it in a terminal too"
      lead="One file and Node.js, nothing else to install. Capture a machine before you wipe it, see what the new one is missing, and install it. The commands behave in scripts, and the full-screen app is for everything else."
      className="bg-panel"
    >
      <div className="mb-8 flex max-w-2xl items-center gap-2 rounded-md bg-fill py-1.5 pr-1.5 pl-4">
        <code className="min-w-0 flex-1 font-mono text-[12px] leading-5 break-all text-soft">{COMMAND}</code>
        <CopyButton variant="ghost" size="icon-sm" value={COMMAND} label="Copy the command" iconOnly />
      </div>
      <TerminalTabs
        tabs={VIEWS.map(({ id, name, detail }) => ({
          id,
          name,
          detail,
          frame: (
            <>
              <TerminalFrame lines={terminalFrame(id, WIDE, 34)} label={label(name)} className="text-[calc((100cqw-42px)/var(--columns)*1.665)] max-lg:hidden" columns={WIDE} />
              <TerminalFrame lines={terminalFrame(id, MEDIUM, 32)} label={label(name)} className="text-[calc((100cqw-42px)/var(--columns)*1.665)] max-sm:hidden lg:hidden" columns={MEDIUM} />
              <TerminalFrame lines={terminalFrame(id, NARROW, 30)} label={label(name)} className="text-[min(13px,calc((100cqw-26px)/var(--columns)*1.665))] sm:hidden" columns={NARROW} />
            </>
          ),
        }))}
      />
    </Section>
  );
}

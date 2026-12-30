import { previewStack, STACKS, type Profile, type Stack } from "@bootstack/core";
import { Check } from "lucide-react";
import { memo } from "react";
import { Cell } from "@/components/cell";
import { setup } from "@/lib/setup-store";
import { cn } from "@/lib/utils";
import type { AutomaticPlan } from "./filters";

interface StacksProps {
  profile: Profile;
  automatic: AutomaticPlan;
  selected: ReadonlySet<string>;
}

/** What choosing it would change, or a mark when it is part of the setup. */
function Effect({ profile, stack }: { profile: Profile; stack: Stack }) {
  if (profile.stacks.includes(stack.id)) return <Check aria-hidden className="size-4 stroke-2" />;
  const { added } = previewStack(profile, stack.id);
  return (
    <span className="font-mono text-[11px] text-faint">
      <span className="sr-only">would add </span>+{added.length}
    </span>
  );
}

/** Ready-made groups that add up: each says how many apps it would really add. */
export const StackList = memo(function StackList({ profile, automatic, selected }: StacksProps) {
  return (
    <section aria-labelledby="stacks-title">
      <h2 id="stacks-title" className="px-5 pt-4 pb-1.5 text-[13px] font-semibold">
        Stacks
      </h2>
      <ul>
        {STACKS.map((stack) => {
          const on = profile.stacks.includes(stack.id);
          return (
            <li key={stack.id}>
              <button
                type="button"
                aria-pressed={on}
                title={stack.description}
                onClick={() => setup.toggleStack(stack.id)}
                className="group flex h-8 w-full items-center gap-2.5 px-5 text-left text-[13px] transition-colors hover:bg-fill focus-visible:-outline-offset-2"
              >
                <StackGlyph stack={stack} automatic={automatic} selected={selected} />
                <span className={cn("min-w-0 flex-1 truncate", on ? "font-semibold" : "text-soft group-hover:text-ink")}>{stack.name}</span>
                <Effect profile={profile} stack={stack} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
});

/** The same choice in one line, for screens without room for the side column. */
export const StackStrip = memo(function StackStrip({ profile, automatic, selected }: StacksProps) {
  return (
    <ul aria-label="Stacks" className="scrollbar-none relative flex gap-2 overflow-x-auto px-4 py-3 lg:px-5">
      {STACKS.map((stack) => {
        const on = profile.stacks.includes(stack.id);
        return (
          <li key={stack.id} className="shrink-0">
            <button
              type="button"
              aria-pressed={on}
              onClick={() => setup.toggleStack(stack.id)}
              className={cn("flex h-10 items-center gap-2.5 rounded-md border px-3 text-sm transition-colors", on ? "border-ink" : "border-edge/60 hover:border-edge")}
            >
              <StackGlyph stack={stack} automatic={automatic} selected={selected} />
              <span className="font-medium">{stack.name}</span>
              <Effect profile={profile} stack={stack} />
            </button>
          </li>
        );
      })}
    </ul>
  );
});

/** Its first nine apps as a tiny block: filled ones are already in the setup. */
function StackGlyph({ stack, automatic, selected }: { stack: Stack } & Pick<StacksProps, "automatic" | "selected">) {
  return (
    <span aria-hidden className="grid shrink-0 grid-cols-3 gap-px">
      {stack.apps.slice(0, 9).map((id, index) => (
        <Cell key={id} source={automatic.get(id)?.resolution?.source ?? null} on={selected.has(id)} delay={index * 20} className="size-[5px] rounded-none" />
      ))}
      {Array.from({ length: Math.max(0, 9 - stack.apps.length) }, (_, index) => (
        <span key={index} className="size-[5px]" />
      ))}
    </span>
  );
}

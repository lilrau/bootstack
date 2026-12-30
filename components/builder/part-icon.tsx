import { getApp, requirementsOf, type Step, type StepType } from "@bootstack/core";
import { FolderGit2, Package, Play, SquareTerminal, Terminal, Users } from "lucide-react";
import { AppIcon } from "@/components/brand-icon";
import { cn } from "@/lib/utils";

export const STEP_ICONS: Record<StepType, typeof Play> = {
  service: Play,
  group: Users,
  shell: SquareTerminal,
  dotfiles: FolderGit2,
  command: Terminal,
};

const LINE = "size-4 shrink-0 stroke-[1.75] text-faint";

/** In front of the name of anything a plan installs: the app's logo, or a parcel for a package typed by hand. */
export function ItemIcon({ item, className }: { item: { key: string; name: string }; className?: string }) {
  if (item.key.startsWith("app:")) return <AppIcon id={item.key.slice(4)} name={item.name} className={cn("size-4", className)} />;
  return <Package aria-hidden className={cn(LINE, className)} />;
}

/** The logo of the app a step is about, like Docker for its service, or else the kind of step. */
export function StepIcon({ step, className }: { step: Step; className?: string }) {
  const app = getApp(requirementsOf(step)[0] ?? "");
  if (app) return <AppIcon id={app.id} name={app.name} className={cn("size-4", className)} />;
  const Icon = STEP_ICONS[step.type];
  return <Icon aria-hidden className={cn(LINE, className)} />;
}

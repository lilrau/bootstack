import { DISTRO_LIST, type DistroId } from "./distros";
import { createPlan } from "./resolver";
import type { Profile } from "./schema";

export interface Coverage {
  distro: DistroId;
  ready: number;
  total: number;
  /** Names of what is left out there. */
  missing: string[];
}

/** How much of a setup each distro can install, which answers "what if I switch?". */
export function coverage(profile: Profile): Coverage[] {
  return DISTRO_LIST.map((distro) => {
    const plan = createPlan(profile, distro.id);
    const missing = plan.items.filter((item) => item.status === "unavailable").map((item) => item.name);
    return { distro: distro.id, ready: plan.items.length - missing.length, total: plan.items.length, missing };
  });
}

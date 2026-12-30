import { packageText, type PlanItem } from "@bootstack/core";

export const itemPackages = (item: PlanItem): string => (item.resolution ? packageText(item.resolution) : "");

/** "Added …" becomes "added …" inside another sentence. */
export const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

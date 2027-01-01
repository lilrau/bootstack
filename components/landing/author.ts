import { AUTHOR } from "@/lib/site";

/** The contacts, in the order of their keys. */
export const CONTACTS = Object.entries(AUTHOR.links) as [keyof typeof AUTHOR.links, string][];

/** The colors of the letters, one after the other: those of the six sources, with neighbors that differ. */
export const LETTERS = ["script", "aur", "vendor", "snap", "native", "flatpak"] as const;

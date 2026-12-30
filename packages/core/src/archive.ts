import { strToU8, zipSync, type Zippable } from "fflate";
import type { BundleFile } from "./readme";

/** Packs a bundle as a zip whose script stays executable after unpacking on Linux. */
/** A setup's name as the name of a folder: "Máquina do trabalho" becomes "maquina-do-trabalho". */
export function folderName(name: string, fallback: string): string {
  const plain = name.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
  return plain.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || fallback;
}

export function zipBundle(files: readonly BundleFile[], folder: string, modified: Date): Uint8Array {
  const unix = 3;
  const entries = files.map((file) => [
    `${folder}/${file.path}`,
    [strToU8(file.content), { os: unix, attrs: ((file.executable ? 0o100755 : 0o100644) << 16) >>> 0, mtime: modified }],
  ]);
  return zipSync(Object.fromEntries(entries) as Zippable, { level: 9 });
}

import { createBundle, folderName, generateReadme, generateScript, scriptFilename, serializeProfile, SETUP_FILENAME, zipBundle, type Plan, type Profile } from "@bootstack/core";
import { downloadFile } from "./browser";

export type FileId = "script" | "json" | "readme";

export interface SetupFile {
  id: FileId;
  name: string;
  mime: string;
  content: string;
}

export function setupFile(id: FileId, profile: Profile, plan: Plan): SetupFile {
  switch (id) {
    case "script":
      return { id, name: scriptFilename(plan), mime: "text/x-shellscript", content: generateScript(plan) };
    case "json":
      return { id, name: SETUP_FILENAME, mime: "application/json", content: serializeProfile(profile) };
    case "readme":
      return { id, name: "README.md", mime: "text/markdown", content: generateReadme(profile, window.location.origin) };
  }
}

export function downloadSetupFile(id: FileId, profile: Profile, plan: Plan): void {
  const { name, content, mime } = setupFile(id, profile, plan);
  downloadFile(name, content, mime);
}

/** A folder ready to push to GitHub: README, setup and script. */
export function downloadRepository(profile: Profile): void {
  const folder = folderName(profile.name, "my-setup");
  const archive = zipBundle(createBundle(profile, window.location.origin), folder, new Date());
  downloadFile(`${folder}.zip`, new Uint8Array(archive), "application/zip");
}

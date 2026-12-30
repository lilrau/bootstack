"use client";

import { CUSTOM_MANAGERS, customPackageError, DISTROS, type CustomManager, type DistroId } from "@bootstack/core";
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { setup } from "@/lib/setup-store";

const LABELS: Record<Exclude<CustomManager, "native">, string> = {
  apt: "APT",
  pacman: "Pacman",
  dnf: "DNF",
  zypper: "Zypper",
  apk: "APK",
  flatpak: "Flathub app ID",
  aur: "AUR",
  snap: "Snap Store",
};

const PLACEHOLDERS: Partial<Record<CustomManager, string>> = {
  flatpak: "org.example.App",
  aur: "package-name-bin",
};

/** Packages the catalog does not have, by the name their manager knows. */
export function CustomForm({ distro, existing }: { distro: DistroId; existing: ReadonlySet<string> }) {
  const [choice, setChoice] = useState<CustomManager>("native");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  // The name of a package belongs to its distro: another one may call it something else, or something else by it.
  const manager = choice === "native" ? DISTROS[distro].manager : choice;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const problem = customPackageError(manager, trimmed) ?? ([manager, choice].some((id) => existing.has(`${id}:${trimmed}`)) ? "That package is already in your setup" : null);
    setError(problem);
    if (problem) return;
    setup.addCustom({ manager, name: trimmed });
    setName("");
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-wrap items-start gap-2 px-4 py-4 lg:px-5">
      <Select aria-label="Package manager" value={choice} onChange={(event) => setChoice(CUSTOM_MANAGERS.find((id) => id === event.target.value) ?? "native")} className="w-full sm:w-48">
        <option value="native">{DISTROS[distro].shortName} package</option>
        {Object.entries(LABELS)
          .filter(([id]) => id !== DISTROS[distro].manager)
          .map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
      </Select>
      <div className="min-w-0 flex-1">
        <Input
          aria-label="Package name"
          placeholder={PLACEHOLDERS[manager] ?? "package-name"}
          value={name}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error !== null}
          aria-describedby={error ? "custom-error" : undefined}
          className="font-mono text-[13px]"
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
        />
        {error ? (
          <p id="custom-error" role="alert" className="mt-1.5 text-[13px] text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <Button type="submit" variant="outline">
        <Plus />
        Add package
      </Button>
    </form>
  );
}

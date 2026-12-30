"use client";

import {
  createPlan,
  createProfile,
  DEFAULT_DOTFILES_DIRECTORY,
  DISTROS,
  ONE_COMMAND,
  parseStep,
  pastedCommand,
  SERVICES,
  SHELLS,
  stepKey,
  type DistroId,
  type DotfilesMethod,
  type ProfileIssue,
  type Shell,
  type Step,
  type StepType,
} from "@bootstack/core";
import { Plus } from "lucide-react";
import { useId, useState, type ClipboardEvent, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { setup } from "@/lib/setup-store";
import { CommandBlock } from "./command-block";
import { STEP_ICONS } from "./part-icon";

export const STEP_KINDS: readonly { type: StepType; label: string; detail: string }[] = [
  { type: "service", label: "Start a service", detail: "Docker, SSH, Syncthing or any unit, now and at boot" },
  { type: "group", label: "Join a group", detail: "Use Docker or libvirt without sudo" },
  { type: "shell", label: "Set the login shell", detail: "zsh, fish or nushell in every new terminal" },
  { type: "dotfiles", label: "Apply dotfiles", detail: "From a Git repository, with stow, chezmoi or a bare checkout" },
  { type: "command", label: "Run a command", detail: "Anything else, exactly as you write it" },
];

export function AddStepMenu({ onSelect }: { onSelect: (type: StepType) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="xs">
          <Plus />
          Add a step
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        {STEP_KINDS.map(({ type, label, detail }) => {
          const Icon = STEP_ICONS[type];
          return (
            <DropdownMenuItem key={type} onSelect={() => onSelect(type)} className="items-start">
              <Icon aria-hidden className="mt-0.5" />
              <span>
                {label}
                <span className="block text-[13px] text-faint">{detail}</span>
              </span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Text of every field; empty ones are left out of the step. */
type Fields = Partial<Record<"name" | "shell" | "repo" | "method" | "branch" | "directory" | "packages" | "run" | "unless", string>> & { user?: boolean; root?: boolean };

function fieldsOf(step: Step | undefined): Fields {
  if (!step) return {};
  switch (step.type) {
    case "service":
      return { name: step.name, user: step.user ?? false };
    case "group":
      return { name: step.name };
    case "shell":
      return { shell: step.shell };
    case "dotfiles":
      return { repo: step.repo, method: step.method, branch: step.branch ?? "", directory: step.directory ?? "", packages: step.packages?.join(" ") ?? "" };
    case "command":
      return { run: step.run, name: step.name ?? "", unless: step.unless ?? "", root: step.root ?? false };
  }
}

function buildStep(type: StepType, fields: Fields): unknown {
  const text = (value: string | undefined) => (value?.trim() ? value.trim() : undefined);
  const defined = (value: object) => Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== false));
  switch (type) {
    case "service":
      return defined({ type, name: fields.name?.trim() ?? "", user: fields.user });
    case "group":
      return { type, name: fields.name?.trim() ?? "" };
    case "shell":
      return { type, shell: fields.shell ?? "zsh" };
    case "dotfiles": {
      const method = fields.method ?? "stow";
      return defined({
        type,
        repo: fields.repo?.trim() ?? "",
        method,
        branch: text(fields.branch),
        directory: method === "chezmoi" ? undefined : text(fields.directory),
        packages: method === "stow" ? text(fields.packages)?.split(/[\s,]+/) : undefined,
      });
    }
    case "command":
      return defined({ type, run: fields.run ?? "", name: text(fields.name), unless: text(fields.unless), root: fields.root });
  }
}

const METHODS: Record<DotfilesMethod, string> = {
  stow: "Link its folders into my home with stow",
  chezmoi: "Apply it with chezmoi",
  bare: "Check it out over my home, as a bare repository",
  clone: "Only clone it",
};
const SHELL_NAMES: Record<Shell, string> = { bash: "Bash", zsh: "Zsh", fish: "fish", nu: "Nushell" };

interface StepDialogProps {
  /** Which step to edit, or only a type for a new one. */
  editing: { type: StepType; key?: string } | null;
  steps: readonly Step[];
  distro: DistroId;
  onClose: () => void;
}

export function StepDialog({ editing, steps, distro, onClose }: StepDialogProps) {
  const kind = STEP_KINDS.find((entry) => entry.type === editing?.type);
  return (
    <Dialog open={editing !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {editing && kind ? (
        <DialogContent title={kind.label} description={kind.detail}>
          <StepForm key={editing.key ?? editing.type} {...editing} step={steps.find((step) => stepKey(step) === editing.key)} distro={distro} onClose={onClose} />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

interface StepFormProps {
  type: StepType;
  step: Step | undefined;
  distro: DistroId;
  onClose: () => void;
}

function StepForm({ type, step, distro, onClose }: StepFormProps) {
  const [fields, setFields] = useState<Fields>(() => fieldsOf(step));
  const [errors, setErrors] = useState<readonly ProfileIssue[]>([]);
  const change = (next: Fields) => {
    setFields({ ...fields, ...next });
    setErrors([]);
  };
  const parsed = parseStep(buildStep(type, fields));
  const preview = parsed.ok ? createPlan(createProfile({ distro, steps: [parsed.step] })) : null;
  const actions = preview?.stages.find((stage) => stage.id === "setup")?.tasks.flatMap((task) => task.actions) ?? [];
  const planned = preview?.steps[0];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!parsed.ok) {
      setErrors(parsed.errors);
      return;
    }
    setup.putStep(parsed.step, step ? stepKey(step) : undefined);
    onClose();
  };
  const errorOf = (path: string) => errors.find((issue) => issue.path === path || issue.path.startsWith(`${path}[`))?.message;
  const text = (name: Exclude<keyof Fields, "user" | "root">, label: string, options: { placeholder?: string; hint?: string; list?: string } = {}) => (
    <Field label={label} error={errorOf(name)} hint={options.hint}>
      {(props) => (
        <Input
          {...props}
          {...(options.placeholder ? { placeholder: options.placeholder } : {})}
          {...(options.list ? { list: options.list } : {})}
          value={fields[name] ?? ""}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          className={name === "name" && type === "command" ? "" : "font-mono text-[13px]"}
          onChange={(event) => change({ [name]: event.target.value })}
          {...(name === "run" || name === "unless" ? { onPaste: (event: ClipboardEvent<HTMLInputElement>) => pasteCommand(event, name) } : {})}
        />
      )}
    </Field>
  );
  /** The field would join several lines into one command that nobody wrote. */
  const pasteCommand = (event: ClipboardEvent<HTMLInputElement>, name: "run" | "unless") => {
    const pasted = event.clipboardData.getData("text");
    if (!/[\r\n]/.test(pasted.trim())) return;
    event.preventDefault();
    const command = pastedCommand(pasted);
    if (command === null) return setErrors([{ path: name, message: ONE_COMMAND }]);
    const { value, selectionStart, selectionEnd } = event.currentTarget;
    change({ [name]: `${value.slice(0, selectionStart ?? value.length)}${command}${value.slice(selectionEnd ?? value.length)}` });
  };
  const check = (name: "user" | "root", label: string) => (
    <label className="flex items-center gap-2.5 text-sm">
      <input type="checkbox" className="size-4 accent-ink" checked={fields[name] ?? false} onChange={(event) => change({ [name]: event.target.checked })} />
      {label}
    </label>
  );

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {type === "service" ? (
        <>
          {text("name", "Service", { placeholder: "docker", list: "known-services", hint: "Known names become the right unit on each distro. Anything else is used as written" })}
          <datalist id="known-services">
            {SERVICES.filter((service) => service.units[distro]).map((service) => (
              <option key={service.id} value={service.id}>
                {service.name}
              </option>
            ))}
          </datalist>
          {check("user", "Run it for my user only")}
        </>
      ) : null}
      {type === "group" ? text("name", "Group", { placeholder: "docker" }) : null}
      {type === "shell" ? (
        <Field label="Shell" error={errorOf("shell")}>
          {(props) => (
            <Select {...props} className="w-full" value={fields.shell ?? "zsh"} onChange={(event) => change({ shell: event.target.value })}>
              {SHELLS.map((shell) => (
                <option key={shell} value={shell}>
                  {SHELL_NAMES[shell]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
      {type === "dotfiles" ? (
        <>
          {text("repo", "Repository", { placeholder: "https://github.com/you/dotfiles" })}
          <Field label="How to put them in place" error={errorOf("method")}>
            {(props) => (
              <Select {...props} className="w-full" value={fields.method ?? "stow"} onChange={(event) => change({ method: event.target.value })}>
                {Object.entries(METHODS).map(([method, label]) => (
                  <option key={method} value={method}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {(fields.method ?? "stow") === "stow" ? text("packages", "Folders to link", { placeholder: "zsh nvim git", hint: "Empty links every folder in the repository" }) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            {fields.method === "chezmoi" ? null : text("directory", "Keep it in", { placeholder: DEFAULT_DOTFILES_DIRECTORY })}
            {text("branch", "Branch", { placeholder: "the default one" })}
          </div>
        </>
      ) : null}
      {type === "command" ? (
        <>
          {text("run", "Command", { placeholder: "git config --global init.defaultBranch main" })}
          {text("name", "What it does", { placeholder: "Set the default Git branch" })}
          {text("unless", "Skip it when this succeeds", { placeholder: "git config --global init.defaultBranch", hint: "So running the script twice is harmless" })}
          {check("root", "Run it as root")}
          <p className="text-[13px] text-pretty text-faint">Commands stay in the script and the JSON file. Share links leave them out, so nobody runs something they did not read.</p>
        </>
      ) : null}

      {errors.some((issue) => issue.path === "") ? (
        <p role="alert" className="text-[13px] text-danger">
          {errors.find((issue) => issue.path === "")?.message}
        </p>
      ) : null}
      {planned?.reason ? <p className="text-[13px] text-danger">{planned.reason}</p> : null}
      {actions.length > 0 ? (
        <div>
          <p className="mb-1.5 text-[13px] text-faint">What it runs on {DISTROS[distro].name}</p>
          <CommandBlock actions={actions} label="these commands" />
        </div>
      ) : null}
      <div className="flex gap-2 pt-2">
        <Button type="submit">{step ? "Save step" : "Add step"}</Button>
        <DialogClose asChild>
          <Button variant="ghost">Cancel</Button>
        </DialogClose>
      </div>
    </form>
  );
}

interface FieldProps {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  children: (props: { id: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode;
}

function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const text = error ?? hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      {children({ id, "aria-invalid": error !== undefined, ...(text ? { "aria-describedby": `${id}-text` } : {}) })}
      {text ? (
        <p id={`${id}-text`} {...(error ? { role: "alert" } : {})} className={error ? "mt-1.5 text-[13px] text-danger" : "mt-1.5 text-[13px] text-faint"}>
          {text}
        </p>
      ) : null}
    </div>
  );
}

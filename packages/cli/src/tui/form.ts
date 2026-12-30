import { DOTFILES_METHODS, ONE_COMMAND, parseStep, pastedCommand, SHELLS, stepKey, type Step, type StepType } from "@bootstack/core";
import { editInput, insertText, textInput, type TextInput } from "./input";

/** A form for one step. Checking the values is up to the schema in the core. */
export type Field = { id: string; label: string; help: string } & (
  | { kind: "text"; input: TextInput; /** Shown while it is empty. */ empty: string }
  | { kind: "choice"; options: readonly string[]; index: number }
  | { kind: "toggle"; on: boolean }
);

export interface StepForm {
  type: StepType;
  /** Key of the step it edits, or null for a new one. */
  replaces: string | null;
  fields: readonly Field[];
  /** Field under the cursor, by ID. */
  focus: string;
  errors: Readonly<Record<string, string>>;
}

export const FORM_TITLES: Record<StepType, string> = {
  group: "Join a group",
  service: "Start a service",
  shell: "Login shell",
  dotfiles: "Dotfiles",
  command: "Your own command",
};

const text = (id: string, label: string, help: string, empty: string, value = ""): Field => ({ id, label, help, kind: "text", empty, input: textInput(value) });
const toggle = (id: string, label: string, help: string, on = false): Field => ({ id, label, help, kind: "toggle", on });
const choice = (id: string, label: string, help: string, options: readonly string[], value: string): Field => ({
  id,
  label,
  help,
  kind: "choice",
  options,
  index: Math.max(0, options.indexOf(value)),
});

function fieldsFor(type: StepType, step: Step | null): Field[] {
  switch (type) {
    case "group":
      return [text("name", "Group", "Adds your user to it, like docker or libvirt", "", step?.type === "group" ? step.name : "")];
    case "service": {
      const known = step?.type === "service" ? step : null;
      return [
        text("name", "Service", "Starts now and at every boot, like docker or syncthing", "", known?.name),
        toggle("user", "Only for me", "Runs as your user instead of the whole system", known?.user),
      ];
    }
    case "shell":
      return [choice("shell", "Shell", "What a new terminal opens", SHELLS, step?.type === "shell" ? step.shell : "zsh")];
    case "dotfiles": {
      const known = step?.type === "dotfiles" ? step : null;
      return [
        text("repo", "Repository", "The address you clone it from", "https://github.com/you/dotfiles", known?.repo),
        choice("method", "Method", "stow links folders, chezmoi applies it, bare checks it out over your home, clone only downloads it", DOTFILES_METHODS, known?.method ?? "stow"),
        text("branch", "Branch", "Which branch to use", "the default one", known?.branch),
        text("directory", "Keep it in", "Folder in your home for the repository", "~/.dotfiles", known?.directory),
        text("packages", "Folders", "Folders to link, with spaces between them", "all of them", known?.packages?.join(" ")),
      ];
    }
    case "command": {
      const known = step?.type === "command" ? step : null;
      return [
        text("run", "Command", "Runs with sh, after everything else", "", known?.run),
        text("name", "Name", "What it does, shown instead of the command", "optional", known?.name),
        text("unless", "Skip when", "The command is skipped when this one succeeds, like test -d ~/.nvm", "never", known?.unless),
        toggle("root", "As root", "Runs with sudo", known?.root),
      ];
    }
  }
}

export function openForm(type: StepType, step: Step | null = null): StepForm {
  const fields = fieldsFor(type, step);
  return { type, replaces: step ? stepKey(step) : null, fields, focus: fields[0]?.id ?? "", errors: {} };
}

const chosen = (form: StepForm, id: string): string => {
  const field = form.fields.find((entry) => entry.id === id);
  return field?.kind === "choice" ? (field.options[field.index] ?? "") : "";
};

/** Fields that mean something with the current choices. */
export function visibleFields(form: StepForm): readonly Field[] {
  if (form.type !== "dotfiles") return form.fields;
  const method = chosen(form, "method");
  return form.fields.filter((field) => (field.id !== "directory" || method !== "chezmoi") && (field.id !== "packages" || method === "stow"));
}

/** The step the form describes. Problems stay in the form, next to their field. */
export function readForm(form: StepForm): { step: Step } | { form: StepForm } {
  const value: Record<string, unknown> = { type: form.type };
  for (const field of visibleFields(form)) {
    if (field.kind === "toggle") {
      if (field.on) value[field.id] = true;
    } else if (field.kind === "choice") value[field.id] = field.options[field.index];
    else {
      const typed = field.input.value.trim();
      const required = field.id === visibleFields(form)[0]?.id;
      if (typed !== "" || required) value[field.id] = field.id === "packages" ? typed.split(/\s+/) : typed;
    }
  }
  const result = parseStep(value);
  if (result.ok) return { step: result.step };
  const errors: Record<string, string> = {};
  for (const issue of result.errors) errors[issue.path.split(/[.[]/)[0] ?? ""] ??= issue.message;
  return { form: { ...form, errors, focus: visibleFields(form).find((field) => errors[field.id])?.id ?? form.focus } };
}

function changeField(form: StepForm, id: string, field: Field): StepForm {
  const { [id]: _solved, ...errors } = form.errors;
  return { ...form, errors, fields: form.fields.map((other) => (other.id === id ? field : other)) };
}

function moveFocus(form: StepForm, step: number): StepForm {
  const fields = visibleFields(form);
  const index = fields.findIndex((field) => field.id === form.focus);
  return { ...form, focus: fields[(index + step + fields.length) % fields.length]?.id ?? form.focus };
}

/** Keys inside a form, except for the ones that send or close it. */
export function editForm(form: StepForm, key: string, typed: string): StepForm {
  if (key === "tab" || key === "down" || key === "ctrl+n") return moveFocus(form, 1);
  if (key === "shift+tab" || key === "up" || key === "ctrl+p") return moveFocus(form, -1);
  const field = form.fields.find((entry) => entry.id === form.focus);
  if (!field) return form;
  if (field.kind === "text") {
    const input = editInput(field.input, key, typed);
    return input ? changeField(form, field.id, { ...field, input }) : form;
  }
  const step = key === "left" || key === "h" ? -1 : key === "right" || key === "l" || key === "space" ? 1 : 0;
  if (step === 0) return form;
  if (field.kind === "toggle") return changeField(form, field.id, { ...field, on: !field.on });
  return changeField(form, field.id, { ...field, index: (field.index + step + field.options.length) % field.options.length });
}

export function pasteIntoForm(form: StepForm, pasted: string): StepForm {
  const field = form.fields.find((entry) => entry.id === form.focus);
  if (field?.kind !== "text") return form;
  const isCommand = field.id === "run" || field.id === "unless";
  // Terminals send the line breaks of a paste as the Enter key.
  const text = isCommand ? pastedCommand(pasted.replace(/\r\n?/g, "\n")) : pasted;
  if (text === null) return { ...form, errors: { ...form.errors, [field.id]: ONE_COMMAND } };
  return changeField(form, field.id, { ...field, input: insertText(field.input, text) });
}

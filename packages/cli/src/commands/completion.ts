import { CATALOG, CATEGORIES, DISTRO_IDS, shellQuote, STACKS } from "@bootstack/core";
import process from "node:process";
import type { Command, ValueKind } from "../args";
import { CliError, EXIT } from "../output";
import { didYouMean } from "../suggest";

export const COMPLETION_SHELLS = ["bash", "zsh", "fish"] as const;
type CompletionShell = (typeof COMPLETION_SHELLS)[number];

const stackIds = STACKS.map((stack) => stack.id);
const names = (command: Command) => [command.name, ...(command.aliases ?? [])];

/** The words that can stand for an argument, for kinds with a fixed list. */
function choices(kind: ValueKind | undefined, commands: readonly Command[]): readonly string[] | null {
  switch (kind) {
    case "distro":
      return DISTRO_IDS;
    case "category":
      return CATEGORIES.map((category) => category.id);
    case "stack":
      return stackIds;
    case "app":
      return CATALOG.map((app) => app.id);
    case "shell":
      return COMPLETION_SHELLS;
    case "command":
      return commands.map((command) => command.name);
    default:
      return null;
  }
}

const KINDS_WITH_CHOICES = ["distro", "category", "stack", "app", "shell", "command"] as const satisfies readonly ValueKind[];

// ---- bash

function bash(commands: readonly Command[]): string {
  const cases = commands.map((command) => {
    const flags = Object.entries(command.options).flatMap(([name, { short }]) => [`--${name}`, ...(short ? [`-${short}`] : [])]);
    const values = Object.entries(command.options).flatMap(([name, { short, value }]) =>
      value ? [`        --${name}${short ? ` | -${short}` : ""}) kind=${value} value=1 ;;`] : [],
    );
    return [
      `    ${names(command).join(" | ")})`,
      `      options='${[...flags, "--help"].join(" ")}' kind=${command.positionals.kind ?? "none"}`,
      ...(values.length > 0 ? ["      case $prev in", ...values, "      esac"] : []),
      "      ;;",
    ].join("\n");
  });
  const lists = KINDS_WITH_CHOICES.map((kind) => `    ${kind}) words='${choices(kind, commands)?.join(" ") ?? ""}' ;;`);
  return `# bash completion for bootstack. Made by: bootstack completion bash
_bootstack() {
  local cur prev options='' kind='' value='' words='' prefix=''
  COMPREPLY=()
  cur=\${COMP_WORDS[COMP_CWORD]}
  prev=\${COMP_WORDS[COMP_CWORD-1]}
  # bash splits "--distro=arch" into three words.
  if [[ $cur == = ]]; then cur=''; elif [[ $prev == = ]]; then prev=\${COMP_WORDS[COMP_CWORD-2]}; fi
  if (( COMP_CWORD == 1 )); then
    mapfile -t COMPREPLY < <(compgen -W '${[...commands.map((command) => command.name), "help", "--help", "--version"].join(" ")}' -- "$cur")
    return
  fi
  case \${COMP_WORDS[1]} in
${cases.join("\n")}
    help) kind=command ;;
  esac
  if [[ -z $value && $cur == -* ]]; then
    mapfile -t COMPREPLY < <(compgen -W "$options" -- "$cur")
    return
  fi
  case $kind in
${lists.join("\n")}
    file | folder)
      compopt -o filenames 2>/dev/null
      if [[ $kind == folder ]]; then mapfile -t COMPREPLY < <(compgen -d -- "$cur"); else mapfile -t COMPREPLY < <(compgen -f -- "$cur"); fi
      return
      ;;
    setup)
      # Setups can be joined: after "base+", the next name completes.
      if [[ $cur == *+* ]]; then prefix=\${cur%+*}+; fi
      mapfile -t COMPREPLY < <(compgen -P "$prefix" -W '${stackIds.join(" ")}' -- "\${cur##*+}"; compgen -f -- "$cur"; [[ -z $prefix ]] || compgen -P "$prefix" -f -- "\${cur##*+}")
      compopt -o filenames 2>/dev/null
      return
      ;;
  esac
  mapfile -t COMPREPLY < <(compgen -W "$words" -- "$cur")
}
complete -F _bootstack bootstack
`;
}

// ---- zsh

function zsh(commands: readonly Command[]): string {
  const action = (kind: ValueKind | undefined): string => {
    if (kind === "setup") return "_bootstack_setups";
    if (kind === "file") return "_files";
    if (kind === "folder") return "_files -/";
    const words = choices(kind, commands);
    return words ? `(${words.join(" ")})` : " ";
  };
  // Brackets end a description unless they are escaped.
  const describe = (text: string) => text.replace(/[[\]\\]/g, "\\$&");
  const cases = commands.map((command) => {
    const specs = Object.entries(command.options).flatMap(([name, { short, help, value }]) => {
      const exclude = short ? `(-${short} --${name})` : "";
      const tail = `[${describe(help)}]${value ? `:${value}:${action(value)}` : ""}`;
      return [shellQuote(`${exclude}--${name}${value ? "=" : ""}${tail}`), ...(short ? [shellQuote(`${exclude}-${short}${value ? "+" : ""}${tail}`)] : [])];
    });
    const { kind, max } = command.positionals;
    const rest = kind ? [shellQuote(`${max === 1 ? "1" : "*"}:${kind}:${action(kind)}`)] : [];
    return `    ${names(command).join(" | ")})\n      _arguments -s \\\n        ${[...specs, "'--help[Show the help]'", ...rest].join(" \\\n        ")}\n      ;;`;
  });
  const entries = (list: readonly { id: string; text: string }[]) => list.map(({ id, text }) => `    ${shellQuote(`${id}:${text}`)}`).join("\n");
  return `#compdef bootstack
# zsh completion for bootstack. Made by: bootstack completion zsh
_bootstack_setups() {
  local ret=1
  local -a stacks
  stacks=(
${entries(STACKS.map((stack) => ({ id: stack.id, text: stack.description })))}
  )
  # Setups can be joined: after "base+", the next name completes.
  compset -P '*+'
  _describe -t stacks stack stacks && ret=0
  _files && ret=0
  return ret
}

_bootstack() {
  local -a commands
  commands=(
${entries([...commands.map((command) => ({ id: command.name, text: command.summary })), { id: "help", text: "Show the help" }])}
  )
  if (( CURRENT == 2 )); then
    _describe -t commands command commands
    return
  fi
  local command=$words[2]
  shift words
  (( CURRENT-- ))
  case $command in
${cases.join("\n")}
    help)
      _describe -t commands command commands
      ;;
  esac
}

if [[ $funcstack[1] == _bootstack ]]; then
  _bootstack "$@"
else
  compdef _bootstack bootstack
fi
`;
}

// ---- fish

const fishQuote = (text: string) => `'${text.replace(/['\\]/g, "\\$&")}'`;

function fish(commands: readonly Command[]): string {
  const argument = (kind: ValueKind | undefined): string => {
    if (kind === "setup") return "-F -a '(__bootstack_stacks)'";
    if (kind === "file") return "-F";
    if (kind === "folder") return "-a '(__fish_complete_directories)'";
    const words = choices(kind, commands);
    return words ? `-a '${words.join(" ")}'` : "";
  };
  const lines = commands.flatMap((command) => {
    const when = `complete -c bootstack -n '__fish_seen_subcommand_from ${names(command).join(" ")}'`;
    return [
      `complete -c bootstack -n __fish_use_subcommand -a ${command.name} -d ${fishQuote(command.summary)}`,
      ...(command.positionals.kind && argument(command.positionals.kind) ? [`${when} ${argument(command.positionals.kind)}`] : []),
      ...Object.entries(command.options).map(([name, { short, help, value }]) =>
        [when, ...(short ? [`-s ${short}`] : []), `-l ${name}`, ...(value ? [`-r ${argument(value)}`.trim()] : []), `-d ${fishQuote(help)}`].join(" "),
      ),
    ];
  });
  return `# fish completion for bootstack. Made by: bootstack completion fish
function __bootstack_stacks
    # Stacks can be joined: after "base+", the next name completes.
    set -l prefix (string match -r '.*\\+' -- (commandline -ct))
${STACKS.map((stack) => `    printf '%s\\t%s\\n' "$prefix"${stack.id} ${fishQuote(stack.description)}`).join("\n")}
end

complete -c bootstack -f
complete -c bootstack -n __fish_use_subcommand -a help -d 'Show the help'
complete -c bootstack -n '__fish_seen_subcommand_from help' -a '${commands.map((command) => command.name).join(" ")}'
${lines.join("\n")}
`;
}

const SCRIPTS: Record<CompletionShell, (commands: readonly Command[]) => string> = { bash, zsh, fish };

/** Takes the commands as a function, because this one is part of them. */
export const completionCommand = (commands: () => readonly Command[]): Command => ({
  name: "completion",
  group: "Other",
  usage: "<bash | zsh | fish>",
  summary: "Print tab completion for your shell",
  options: {},
  examples: [
    "bootstack completion bash > ~/.local/share/bash-completion/completions/bootstack",
    'bootstack completion zsh > "${fpath[1]}/_bootstack"',
    "bootstack completion fish > ~/.config/fish/completions/bootstack.fish",
  ],
  positionals: { min: 1, max: 1, kind: "shell" },
  async run({ positionals: [name = ""] }) {
    const shell = COMPLETION_SHELLS.find((entry) => entry === name);
    if (!shell) throw new CliError(`There is no completion for "${name}"`, EXIT.usage, [...didYouMean(name, COMPLETION_SHELLS), `Choose one of: ${COMPLETION_SHELLS.join(", ")}`]);
    process.stdout.write(SCRIPTS[shell](commands()));
    return EXIT.ok;
  },
});

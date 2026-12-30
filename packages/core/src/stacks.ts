/**
 * Ready-made groups of apps. A setup can build on several at once: apps that
 * appear in more than one are installed once, and any of them can be left out.
 */
export interface Stack {
  id: string;
  name: string;
  description: string;
  apps: readonly string[];
}

export const STACKS: readonly Stack[] = [
  {
    id: "base",
    name: "Base",
    description: "What a fresh install is missing, on any distro",
    apps: ["git", "curl", "wget", "vim", "htop", "tree", "rsync", "archive-tools"],
  },
  {
    id: "terminal",
    name: "Terminal",
    description: "A modern shell, a multiplexer and faster classics",
    apps: ["zsh", "starship", "tmux", "neovim", "ripgrep", "fd", "bat", "eza", "fzf", "zoxide", "lazygit", "delta", "btop", "jq"],
  },
  {
    id: "full-stack",
    name: "Full-stack dev",
    description: "Editor, runtimes, containers and an API client",
    apps: [
      "git",
      "github-cli",
      "build-tools",
      "vscode",
      "nodejs",
      "pnpm",
      "python",
      "docker",
      "postgresql",
      "dbeaver",
      "bruno",
      "ripgrep",
      "fzf",
      "jq",
      "zsh",
      "firefox",
      "chromium",
    ],
  },
  {
    id: "ai",
    name: "AI dev",
    description: "Python, local models and coding agents",
    apps: ["git", "python", "uv", "ollama", "claude-code", "opencode", "vscode", "nvtop", "jq"],
  },
  {
    id: "devops",
    name: "DevOps",
    description: "Containers, Kubernetes and infrastructure as code",
    apps: ["git", "docker", "lazydocker", "kubectl", "helm", "k9s", "opentofu", "ansible", "aws-cli", "jq", "yq", "direnv"],
  },
  {
    id: "gaming",
    name: "Gaming",
    description: "Launchers, Proton tools and performance overlays",
    apps: [
      "steam",
      "heroic",
      "lutris",
      "protonup-qt",
      "gamemode",
      "mangohud",
      "bottles",
      "discord",
      "obs-studio",
      "firefox",
    ],
  },
  {
    id: "minimal",
    name: "Minimal",
    description: "The essentials for a tidy machine",
    apps: ["firefox", "git", "curl", "vim", "htop", "archive-tools", "vlc"],
  },
  {
    id: "creator",
    name: "Content creator",
    description: "Video, audio, photo and 3D",
    apps: [
      "obs-studio",
      "kdenlive",
      "audacity",
      "gimp",
      "inkscape",
      "krita",
      "blender",
      "darktable",
      "handbrake",
      "ffmpeg",
      "firefox",
      "spotify",
    ],
  },
  {
    id: "sysadmin",
    name: "Sysadmin",
    description: "Remote access, monitoring, automation and backups",
    apps: [
      "openssh-server",
      "tmux",
      "vim",
      "btop",
      "ncdu",
      "nmap",
      "wireguard-tools",
      "ansible",
      "podman",
      "rsync",
      "restic",
      "jq",
      "shellcheck",
      "smartmontools",
      "ufw",
    ],
  },
  {
    id: "office",
    name: "Home and office",
    description: "Documents, mail, meetings and passwords",
    apps: ["firefox", "libreoffice", "thunderbird", "zoom", "keepassxc", "okular", "vlc", "spotify", "deja-dup"],
  },
];

const byId: ReadonlyMap<string, Stack> = new Map(STACKS.map((stack) => [stack.id, stack]));

export function getStack(id: string): Stack | undefined {
  return byId.get(id);
}

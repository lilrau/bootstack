/*
 * Everything the landing page says, in each language. The builder and the CLI
 * speak English only. Both languages have the same type, so a missing phrase
 * does not compile.
 */

import type { DistroId, SourceType } from "@bootstack/core";

export type Locale = "en" | "pt";

export const LOCALES: Record<Locale, { path: string; tag: string; openGraph: string; name: string }> = {
  en: { path: "/", tag: "en", openGraph: "en_US", name: "English" },
  pt: { path: "/pt", tag: "pt-BR", openGraph: "pt_BR", name: "Português" },
};

const en = {
  meta: {
    title: "BootStack: (re)install Linux without starting over",
    description:
      "Pick your apps or bring the machine you have, and get one install script with the right packages for your distro. In the browser and in the terminal.",
  },
  skip: "Skip to content",
  home: "BootStack home",
  github: "BootStack on GitHub",
  language: "Language",
  /** In two parts. A small screen has room for the second one only. */
  open: ["Open the", "builder"],
  carry: (count: number) => ["Continue with", `${count} ${count === 1 ? "app" : "apps"}`],
  hero: {
    title: ["(Re)install", "without starting over"],
    /** The rest of the first line. "Linux" until somebody chooses a distro. */
    system: { debian: "Debian", ubuntu: "Ubuntu", arch: "Arch Linux", fedora: "Fedora", rhel: "RHEL", opensuse: "openSUSE", alpine: "Alpine Linux" } satisfies Record<DistroId, string>,
    /** How wide the widest first line is, in letters of its size. Keeps the page still when the distro changes. */
    titleWidth: 10.5,
    lead: "Every key is an app. Press the ones you use and get one script that installs them all.",
    list: "I already have a package list",
  },
  keyboard: {
    label: (count: number) => `${count} apps`,
    /** How a screen reader names a key. */
    key: (app: string, packages: string, source: string) => `${app}, ${packages} from ${source}`,
    missing: (app: string, distro: string) => `${app}, not available on ${distro}`,
    notHere: (distro: string) => `not available on ${distro}`,
    example: "Example. Press any key to start your own.",
    clear: "Clear",
    /** How a screen reader names the key of a category. */
    category: (name: string, picked: number, count: number) => `${name}: ${picked} of ${count} apps picked`,
    pickAll: (count: number) => `Pick all ${count}`,
    dropAll: (count: number) => `Unpick all ${count}`,
    /** Short enough for a key. */
    categories: {
      browsers: "Web",
      development: "Development",
      cli: "CLI",
      editors: "Editors",
      terminals: "Shell",
      containers: "Infra",
      databases: "Data",
      communication: "Chat",
      media: "Media",
      graphics: "Design",
      productivity: "Office",
      gaming: "Games",
      system: "System",
      security: "Security",
    } as Record<string, string>,
  },
  distro: "Your distro",
  sources: {
    native: (distro: string) => `${distro} repositories`,
    vendor: () => "Vendor repository",
    flatpak: () => "Flathub",
    aur: () => "AUR",
    snap: () => "Snap Store",
    script: () => "Official script",
  } satisfies Record<SourceType, (distro: string) => string>,
};

export type Copy = typeof en;

const pt: Copy = {
  meta: {
    title: "BootStack: (re)construa o Linux sem começar do zero",
    description: "Escolha seus apps ou traga a máquina que você já tem e receba um script de instalação com os pacotes certos para a sua distro. No navegador e no terminal.",
  },
  skip: "Pular para o conteúdo",
  home: "Página inicial do BootStack",
  github: "BootStack no GitHub",
  language: "Idioma",
  open: ["Abrir o", "builder"],
  carry: (count) => ["Continuar com", `${count} ${count === 1 ? "app" : "apps"}`],
  hero: {
    title: ["(Re)construa o", "sem começar do zero"],
    system: { debian: "Debian", ubuntu: "Ubuntu", arch: "Arch Linux", fedora: "Fedora", rhel: "RHEL", opensuse: "openSUSE", alpine: "Alpine" },
    titleWidth: 11.8,
    lead: "Cada tecla é um app. Aperte os que você usa e receba um script que instala todos.",
    list: "Já tenho uma lista de pacotes",
  },
  keyboard: {
    label: (count) => `${count} apps`,
    key: (app, packages, source) => `${app}, ${packages}, origem: ${source}`,
    missing: (app, distro) => `${app}, não disponível no ${distro}`,
    notHere: (distro) => `não disponível no ${distro}`,
    example: "Exemplo. Aperte uma tecla para começar o seu.",
    clear: "Limpar",
    category: (name, picked, count) => `${name}: ${picked} de ${count} apps escolhidos`,
    pickAll: (count) => `Escolher os ${count}`,
    dropAll: (count) => `Tirar os ${count}`,
    categories: {
      browsers: "Web",
      development: "Programação",
      cli: "CLI",
      editors: "Editores",
      terminals: "Shell",
      containers: "Infra",
      databases: "Dados",
      communication: "Chat",
      media: "Mídia",
      graphics: "Design",
      productivity: "Escritório",
      gaming: "Jogos",
      system: "Sistema",
      security: "Segurança",
    },
  },
  distro: "Sua distro",
  sources: {
    native: (distro) => `Repositórios do ${distro}`,
    vendor: () => "Repositório do fabricante",
    flatpak: () => "Flathub",
    aur: () => "AUR",
    snap: () => "Snap Store",
    script: () => "Script oficial",
  },
};

export const COPY: Record<Locale, Copy> = { en, pt };

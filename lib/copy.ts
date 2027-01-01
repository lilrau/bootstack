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
  /** What happens to the keys on the way down the page. */
  story: {
    steps: { label: "Steps", names: ["Choose", "Plan", "Script", "Ready", "Enter"] },
    example: "These are examples.",
    choose: "Press your own keys",
    more: (count: number) => `and ${count} more`,
    plan: { title: "Every app from the right place", text: "BootStack knows what each one is called in your distro, and where to get it." },
    script: {
      title: "Your keys become one script",
      text: "Read every line before you run it. It asks before it starts and skips what you already have.",
      note: "Shortened here. The builder shows every command in full.",
    },
    ready: { title: "Your Linux, back again", text: "Run it on the fresh install, and keep it for the next one.", label: (count: number) => `A keyboard with ${count === 1 ? "this app" : `these ${count} apps`}` },
    /** The note is for languages the builder does not speak. */
    enter: { title: "Press Enter", text: (count: number) => `The builder has all ${count} apps, ready-made stacks and your script.`, note: "" },
  },
  signature: {
    by: "Designed and built by",
    text: "Made in Brazil. Open to work and conversation.",
    contacts: { portfolio: "Portfolio", linkedin: "LinkedIn", github: "GitHub", email: "Email" },
  },
  /** For those who want to know more. */
  facts: {
    label: "Details",
    catalog: (apps: number, distros: number) => `${apps} apps checked against the real repositories of ${distros} distro families`,
    /** Releases without a number. */
    releases: { rolling: "rolling", current: "current release" },
    terminal: { title: "It also runs in your terminal", text: "One file and Node.js, with nothing else to install.", copy: "Copy the command", copied: "Copied", failed: "Could not copy" },
    contribute: { title: "Missing an app? Add it on GitHub", text: "A new app takes about ten lines, and one command checks its names against the real repositories.", add: "How to add an app", report: "Report a problem" },
  },
  footer: { label: "Footer", documentation: "Documentation", schema: "Setup format (JSON Schema)" },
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
  story: {
    steps: { label: "Etapas", names: ["Escolher", "Plano", "Script", "Pronto", "Enter"] },
    example: "Estes são exemplos.",
    choose: "Aperte as suas teclas",
    more: (count) => `e mais ${count}`,
    plan: { title: "Cada app vem do lugar certo", text: "O BootStack sabe o nome de cada um na sua distro e onde buscar." },
    script: {
      title: "Suas teclas viram um script",
      text: "Leia cada linha antes de rodar. Ele pergunta antes de começar e pula o que você já tem.",
      note: "Versão resumida. O builder mostra cada comando completo.",
    },
    ready: { title: "Seu Linux de volta", text: "Rode na instalação nova e guarde para a próxima.", label: (count) => `Um teclado com ${count === 1 ? "este app" : `estes ${count} apps`}` },
    enter: { title: "Aperte Enter", text: (count) => `No builder estão os ${count} apps, conjuntos prontos e o seu script.`, note: "O builder está em inglês." },
  },
  signature: {
    by: "Criado por",
    text: "Feito no Brasil. Aberto a trabalho e a uma boa conversa.",
    contacts: { portfolio: "Portfólio", linkedin: "LinkedIn", github: "GitHub", email: "E-mail" },
  },
  facts: {
    label: "Detalhes",
    catalog: (apps, distros) => `${apps} apps conferidos nos repositórios reais de ${distros} famílias de distros`,
    releases: { rolling: "rolling", current: "versão atual" },
    terminal: { title: "Também roda no seu terminal", text: "Um arquivo e o Node.js, sem instalar mais nada.", copy: "Copiar o comando", copied: "Copiado", failed: "Não foi possível copiar" },
    contribute: { title: "Falta um app? Adicione no GitHub", text: "Um app novo leva umas dez linhas, e um comando confere os nomes nos repositórios reais.", add: "Como adicionar um app", report: "Relatar um problema" },
  },
  footer: { label: "Rodapé", documentation: "Documentação", schema: "Formato do setup (JSON Schema)" },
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

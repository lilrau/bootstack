# BootStack

(Re)install Linux without starting over. Pick your apps, or bring the machine you already have, and BootStack writes one install
script with the right packages for your distro.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/builder-dark.png">
  <img src="docs/builder-light.png" alt="The builder: the catalog on the left, and the plan of a Fedora setup on the right with every package grouped by where it comes from">
</picture>

- **Web**: <https://bootstack.vercel.app>
- **CLI**: the same engine in the terminal, with a full-screen app, `scan` to capture a machine and `apply` to restore it
- **Catalog**: 250 apps, each package name checked against the real repositories

| Family | Verified releases | Also works on |
| --- | --- | --- |
| Debian | 13 | Kali, MX Linux, LMDE, Raspberry Pi OS |
| Ubuntu | 24.04, 26.04 | Linux Mint, Pop!_OS, Zorin OS |
| Arch Linux | rolling | Manjaro, EndeavourOS, CachyOS |
| Fedora | current | Nobara, Ultramarine |
| RHEL | 9, 10 | Rocky, AlmaLinux, CentOS Stream |
| openSUSE | Leap 16, Tumbleweed | Slowroll |
| Alpine | current | postmarketOS |

Apps come from the distro's repositories, the vendor's own repository, Flathub, the AUR, the Snap Store or the project's
official install script. BootStack picks the first one that works, in an order you control, and tells you why.

Package names are verified on x86_64. On ARM most distro packages exist too, but some apps from vendors and Flathub do not.

## Use the web app

1. Open the [builder](https://bootstack.vercel.app/dashboard) and choose your distro.
2. Add a stack such as Terminal, Full-stack dev or Gaming, or tick single apps. Stacks add up: shared apps count once, and
   what you leave out stays out.
3. Read the plan. Every stage shows its packages, where they come from and the exact commands. Click a source to change it.
4. Download the script, preview it, and run it:

   ```sh
   sh bootstack-arch.sh --dry-run   # prints every command, changes nothing
   sh bootstack-arch.sh             # shows the plan and asks before starting
   ```

Everything works from the keyboard. `Ctrl K` (or `Cmd K`) finds apps, stacks, distros and actions, `j` and `k` walk the
catalog, `c` copies the script, and `?` lists the rest.

**Already have a machine?** Press `i` and paste the output of `pacman -Qe`, `apt-mark showmanual`,
`dnf repoquery --userinstalled`, `zypper search -i -t package`, `cat /etc/apk/world`, `flatpak list` or `snap list`, or your old
`install.sh`. You see what each package becomes on your distro, what is new, what nobody has checked there, and what cannot come
along, before anything is added.

**After the packages**, a setup can start services, join groups, set your login shell, apply dotfiles from Git and run your own
commands.

**Export** downloads the script, the `setup.json`, a README, or all three as a folder ready for GitHub. **Share** gives you a
link with the setup inside it, usually under 120 characters. Your own commands and chezmoi dotfiles stay out of links; the file
has everything. Setups are kept in your browser; no server stores them.

You can also write links by hand, for a README or a forum post:

```text
https://bootstack.vercel.app/dashboard#stacks=terminal,gaming&apps=docker,vlc&distro=fedora
```

### What the script does

- Checks the distro, root access and the network before it changes anything
- Enables only what your setup needs: Flathub, snapd, EPEL, RPM Fusion, multilib, an AUR helper or a vendor's signed repository.
  On Alpine it always enables the community repository
- On Arch it upgrades the whole system first, because Arch does not support partial upgrades. `--skip-refresh` leaves that out
- Skips what is already installed or done, so it is safe to run again
- If a group install fails, retries package by package, so one bad name does not stop the rest
- Writes a log, and ends with a summary and the manual steps that are left
- Only adds. An app you take out of a setup stays installed (`bootstack diff` lists it), and versions are not pinned: you get what
  the repositories have that day

| Option | |
| --- | --- |
| `-n`, `--dry-run` | Print every command without running it |
| `-y`, `--yes` | Do not ask for confirmation |
| `-f`, `--force` | Continue if the distro or network check fails |
| `-v`, `--verbose` | Show everything the package managers print |
| `--packages-only` | Leave out what comes after the packages |
| `--skip-refresh` | Do not refresh package lists |
| `--log <file>`, `--no-log` | Where to write the log (default: `~/.local/state/bootstack`), or not to, which also lets commands ask questions |
| `--report <file>` | Also write the results as tab-separated values |

It is plain POSIX `sh`, because Alpine has no bash, and needs nothing from BootStack once you have it. What your setup does starts
at `main()`, near the end; everything before it are the tools it uses.

### When to use something else

- To describe a whole system and roll it back: NixOS.
- To keep many servers in the same state: Ansible.
- To manage only dotfiles: chezmoi or stow. BootStack installs what they configure, and can run either as the last step.
- For a single distro and packages you know by heart, a text file is enough. BootStack starts to pay off when the list has to
  move, or when half of it comes from vendors and Flathub.

## Use the CLI

The CLI is one file and needs only Node.js 18.19 or later. Download it from the site:

```sh
curl -fsSLO https://bootstack.vercel.app/cli/bootstack.mjs
node bootstack.mjs
```

The examples below use the short name. To get it, link the file from a folder in your `PATH`, such as `~/.local/bin`:

```sh
chmod +x bootstack.mjs && mkdir -p ~/.local/bin
ln -s "$PWD/bootstack.mjs" ~/.local/bin/bootstack
```

Or build it from this repository:

```sh
pnpm install && pnpm build:cli
cd packages/cli && npm install -g "$(npm pack --silent)"
```

Without arguments it opens the full-screen app: the same builder in the terminal, with the plan and what this machine already
has.

### Save a machine and restore it

```sh
bootstack scan --with-steps -o my-setup.json   # read-only, no root
bootstack diff my-setup.json                   # on the new machine: what is missing
bootstack apply my-setup.json --dry-run        # every command, nothing changed
bootstack apply my-setup.json
```

`scan` matches installed packages with the catalog and keeps the rest as custom packages. Kernels, drivers and other parts of
the base system are left out (`--json` lists them). `--with-steps` also saves your login shell, enabled services and groups.
If the new machine runs another distro, catalog apps are resolved again for it. Custom packages are not translated between
package managers: they are reported as unavailable instead of guessed. To try them under the same name, use
`bootstack import my-setup.json --distro fedora --same-names`.

### Commands

A setup can be a file, `-` for stdin, a link, the address of a JSON file, or a stack. A plus sign joins several, and where they
differ the first one wins: `bootstack plan base+full-stack+gaming --distro fedora`, `bootstack apply my-setup.json+gaming`.

| Command | |
| --- | --- |
| `ui [setup]` | The full-screen app |
| `plan <setup>` | What a setup installs, from where and why. `--commands` prints every command |
| `diff <setup> [other]` | Compare with this machine, or two setups. `--exit-code` is for scripts |
| `apply <setup>` | Install it on this machine |
| `scan` | Capture this machine as a setup. `--link` prints a link |
| `import [file]` | Turn a package list or an old install script into a setup: `pacman -Qqe \| bootstack import`. `--same-names` also adds packages from another distro that nobody checked on this one, `--exit-code` is for scripts |
| `merge <setup>…` | Combine setups into one. With a single setup, write it out with everything it builds on |
| `generate <setup>` | Write the install script |
| `bundle <setup> -o <folder>` | A README, the setup and the script, ready for Git |
| `share <setup>`, `readme <setup>` | Turn a setup into a link, or into Markdown |
| `validate <setup>`, `doctor [setup]` | Check a setup, or this machine |
| `stacks`, `search [words]`, `info <app>` | Look around the catalog |
| `completion bash\|zsh\|fish`, `schema` | Tab completion, and the JSON Schema of the format |

`bootstack <command> --help` lists the options. Most commands that show something also take `--json`. Results go to stdout and
messages to stderr, so pipes stay clean. Colors follow `NO_COLOR` and turn off outside a terminal.

| Exit code | |
| --- | --- |
| 0 | Everything worked |
| 1 | Something failed, such as a package that did not install |
| 2 | Wrong usage |
| 3 | The machine is not ready or not supported |
| 4 | The setup is not valid |
| 130 | Cancelled |

## The setup format

```json
{
  "$schema": "https://bootstack.vercel.app/schema/profile.v1.json",
  "version": 1,
  "name": "Laptop",
  "distro": "fedora",
  "stacks": ["base", "gaming"],
  "exclude": ["discord"],
  "apps": [{ "id": "docker" }, { "id": "zsh" }, { "id": "vlc", "source": "flatpak" }],
  "custom": [{ "manager": "native", "name": "cowsay" }],
  "steps": [
    { "type": "service", "name": "docker" },
    { "type": "shell", "shell": "zsh" },
    { "type": "dotfiles", "repo": "https://github.com/you/dotfiles", "method": "stow" },
    { "type": "command", "run": "git config --global init.defaultBranch main", "unless": "git config --global init.defaultBranch" }
  ]
}
```

Only `version` and `distro` are required, and a setup that builds on another one gets the distro from there. Editors that know
JSON Schema complete the rest and catch most mistakes; `bootstack validate` finds all of them.

Stacks are kept by name, so a setup gets what is added to them later. Steps of the type `command` run only from files and
stdin, and so do dotfiles applied with chezmoi: links and downloads lose them, so nobody runs something they did not read.

### Build on another setup

Keep what all your machines share in one file, and only the differences in the others:

```json
{
  "version": 1,
  "name": "Laptop",
  "extends": "./base.json",
  "exclude": ["discord", "cowsay"],
  "apps": [{ "id": "zsh" }]
}
```

`extends` takes a path relative to the file, a web address, or a list of them. The setup wins over what it builds on, and earlier
entries win over later ones. `exclude` leaves out apps and other packages of the base. `bootstack validate laptop.json` checks all
the files and shows which one builds on which.

This works in files only. Links, scripts and bundles get the complete setup, and the web app cannot open a file that needs another
one. For a file that stands on its own, run `bootstack merge laptop.json -o complete.json`.

## Add an app to the catalog

1. Add an entry to a file in [`packages/core/src/catalog/apps`](packages/core/src/catalog/apps):

   ```ts
   {
     id: "ripgrep",
     name: "ripgrep",
     description: "Very fast recursive text search",
     category: "cli",
     tags: ["rg", "grep", "search"],
     homepage: "https://github.com/BurntSushi/ripgrep",
     // Same name everywhere, except in RHEL, where it comes from EPEL.
     native: everywhere("ripgrep", { rhel: "epel:ripgrep" }),
   }
   ```

   Other fields: `flatpak`, `snap`, `aur`, `vendor`, `script`, `caveats` (a drawback that makes a source a last resort),
   `notes` (a manual step to show after installing) and `aliases` (other package names `scan` should recognize). `null` in
   `everywhere` means the distro does not package the app; `only` lists just the ones that do. The fields are documented in
   [`types.ts`](packages/core/src/catalog/types.ts).

2. Check the names against the real repositories. This needs Docker and a network, and takes a few minutes:

   ```sh
   pnpm catalog:verify
   ```

   A name that does not exist in **every** verified release of a distro is an error. The result is recorded in
   `verification.json`, and the tests reject any catalog entry that is not in it.

3. Update the icons and run the tests: `pnpm icons && pnpm test`

   Logos come from [Simple Icons](https://simpleicons.org). If it does not have yours, add a single path in a 24x24 box to
   [`scripts/brand-icons`](scripts/brand-icons), with its origin, license and brand color in `sources.json` (an empty color draws it
   in the color of the text). The build shortens it and refuses a logo that still takes more than 6 KB. Logos belong to their
   owners and are only used to say which app is meant.

## Develop

```sh
pnpm install
pnpm dev          # http://localhost:3000
```

| Path | |
| --- | --- |
| `app`, `components`, `lib` | The Next.js site |
| `packages/core` | Catalog, stacks, setup format, resolver, plan, script generator, import. No Node or browser APIs |
| `packages/cli` | The CLI and its full-screen app, bundled into one file |
| `scripts` | Catalog verification, code generation, Docker smoke tests |

| Command | |
| --- | --- |
| `pnpm check` | Lint, types, unit tests, build and E2E |
| `pnpm test` | Unit, script and CLI tests. Every generated variant goes through `sh -n`, `bash -n` and ShellCheck |
| `pnpm test:e2e` | Playwright against the production build. First time: `pnpm exec playwright install chromium` |
| `pnpm test:docker [distro…]` | Installs real packages, twice, in a clean container of each distro |
| `pnpm catalog:verify` | Checks every package name against the real repositories |

The shell functions of the script live in [`runtime.sh`](packages/core/src/script/runtime.sh). After editing it, run
`node scripts/build-runtime.mjs`.

Why things are the way they are: [DECISIONS.md](DECISIONS.md).

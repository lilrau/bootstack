# Decisions

Choices that are not obvious from the code, with what they cost.

## Second pass: from acceptable to worth recommending

### What was only acceptable

**It looked like a template.** Sidebar, grid of cards with checkboxes, code panel. Take the logo away and it could sell
anything. Nothing on screen showed the one thing BootStack knows that others do not: where each package comes from, and what
that costs you.

**The product hid its best work.** The resolver explains every choice and the script does careful things in a careful order,
but the main view was 400 lines of shell. Nobody reads 400 lines to learn that Flathub gets set up for one app.

**It assumed you start from nothing.** People who reinstall Linux already have a machine, a notes file or an old
`install.sh`. The only ways in were a BootStack file or running our CLI on the old system.

**It stopped where the annoying part begins.** After the packages come the services, the login shell, the groups and the
dotfiles. The script printed those as homework.

**The terminal was second class.** For Linux users the terminal is the product, and `bootstack` without arguments printed a
help page and exited with an error.

### The bets

1. **One cell is one app, and its color is how far it is from your distro.** The same square is the checkbox, the stack,
   the plan, the progress bar and the terminal output. Pick another source and the square changes everywhere.
2. **Show the plan, not the bash.** The script is generated from an ordered list of stages, and the interface shows those same
   stages, with the exact commands. A test runs the script and checks that both say the same thing.
3. **Bring the machine you have.** Paste any package list, or the install script you already keep. Names from one distro are
   translated to another, and you see the difference before anything changes.
4. **Finish the job.** Services, groups, login shell, dotfiles and your own commands, declared in the setup and visible in the
   dry run.
5. **A terminal app that needs no browser.** The full builder, the plan and the difference with this machine, in the same
   single file.

## Architecture

**One core, two faces.** The catalog, schema, resolver, generator and scan parser live in `packages/core`, without Node or
browser APIs. The web app and the CLI only call it, and an E2E test checks that both write the same script byte for byte.

**The site stays at the repository root.** Moving it to `apps/web` would be tidier, but would break the existing Vercel
project. The packages sit next to it in a pnpm workspace.

**No backend.** Everything is static. Setups live in the browser, a file or a link. The link keeps the setup in the URL
*fragment*, which browsers never send to a server.

**Share links are compressed against a dictionary of catalog IDs.** A setup of a few stacks takes about 55 to 120 characters,
address included. The dictionary is frozen: changing it would break every link already shared, so a new one needs a new
encoding number. Links made before the dictionary still open. Two bytes of checksum tell a damaged link from a setup, so a link
that a chat program cut short says so instead of opening something else.

**There is a second kind of link that people can write,** `#stacks=terminal&apps=docker&distro=fedora`. It cannot carry
sources, custom packages or steps, and that is fine: it is for a README or an answer on a forum.

**The CLI is a single file, also served by the site.** `scan` is needed right before formatting a machine, when nobody wants
to clone a repository. It runs on Node.js 18.19, the one Ubuntu 24.04 ships. It is not published to npm; that needs the owner's
account.

**There is no license yet.** Choosing one is up to the owner. Until then nobody else may copy or package the code.

## Catalog

**No unverified names.** `pnpm catalog:verify` checks every name against the package indexes of ten releases (read from their
official container images), the Flathub, Snap Store and AUR APIs, and the URLs of vendor repositories and install scripts.
The result is committed, and the tests refuse any name missing from it.

**A name must exist in every verified release of a distro.** When Ubuntu 26.04 has a package and 24.04 does not, the app uses
another source on Ubuntu. Cost: slightly fewer native packages on the newest release. Gain: the script does not depend on
which release you run.

**Debian 12 and Ubuntu 22.04 are not verified.** The script still runs there, with a warning, and reports any missing package.
Derivatives count versions their own way, so for them the name of the release they are made from decides.

**Only x86_64 is verified.** Distro packages usually exist for arm64 too. Vendor repositories and Flathub often have nothing for
it. The script and `doctor` say so on another processor.

**Google Chrome, VS Code and others use the vendor's repository** with the vendor's own signing key. apt limits the key to that
repository (`signed-by`); on Fedora, RHEL and openSUSE it goes into rpm, which has no such limit. On RHEL, the repositories of
Sublime Text and Warp are left out because EL9+ rejects the SHA-1 signatures in their keys. Sublime Text comes from the Snap
Store there; Warp is not available.

## Resolver

**Default order: distro, vendor, Flathub, AUR, Snap, official script.** From most to least integrated with the system's
updates. The user can reorder or turn off sources, and pin one per app.

**Known drawbacks beat the order.** Ubuntu's `firefox` package only installs a snap, and the VS Code Flatpak cannot reach host
compilers. Such sources carry a *caveat* and are chosen automatically only when nothing else exists. Every choice comes with
its reason in the web app, in `plan` and in `--json`.

**A pinned source wins even if that source is turned off.** The more specific choice is the one the user meant.

**Custom packages are never translated.** `apt: libfoo-dev` has no safe automatic equivalent in pacman. In a setup it is
reported as unavailable. An import, and one piece of advice in the plan, offer it under the same name, but never by themselves.

**Names from another distro are offered, not refused and not promised.** Somebody who moves from Arch to Fedora has dozens of
packages that the catalog does not know. Many have the same name on both, some do not, and nobody checked which. Refusing them
all gave a false reason and lost them. Adding them all would promise something we do not know. So the import lists them as "not
checked", unticked, with where the names come from. A wrong name does little harm: the script retries one package at a time and
reports what the package manager could not install. "Cannot come along" is only for what really cannot, such as an AUR package on
Fedora, with its reason. Cost: once added, the plan shows such a package like any other custom package.

**One part of an app stays a package.** `unzip` is one of the packages of Archive tools, but whoever has it did not ask for 7zip.
It is kept by name, and counts as checked when the catalog has the same name for the same app on the new distro. Parts that are
no use alone, such as `npm`, `python-pip` and `gcc-c++`, bring their app.

**An import that leaves something out is not an error.** It exits with 0, so `import && plan` keeps working, and says what stayed
behind. `--exit-code` makes that a 1, as in `diff`.

**Snap is not offered on openSUSE and Alpine.** openSUSE does not package snapd, and Alpine has no systemd.

**Stacks are kept by name, not copied.** A setup stores `stacks`, `exclude` and the apps added by hand. Shared apps count
once, leaving an app out survives adding another stack, and removing a stack only takes what nothing else wants. Cost: when a
stack changes in the catalog, setups that use it change too. The JSON file and the README say which stacks are in use.

**Merging never undoes a choice.** The first setup decides the name, the distro, the order of sources and every pin; the others
add to it. An app that none of the first setup's sources offers takes the one from the setup it came with. `merge` names each
choice that lost and says how many items did not fit. A stack has no distro and no order of sources, so it takes those of the
setup next to it, even when it is written first.

**A setup can build on others, but only as a file.** `extends` is resolved each time the CLI reads the file, with the rules of a
merge, so a change in the base reaches every machine. Everything after that sees one complete setup, and links, scripts and
bundles carry that. Cost: the web app cannot open such a file, because a browser may not read the one next to it. It says so and
names the command that makes a complete one.

**Two things differ from a merge.** What a setup lists under `exclude` stays out even when the base has it, including packages
that are not in the catalog; otherwise there would be no way to have less than the base. Steps of the base run first, because the
steps of the setup may count on them.

**`extends` takes files and web addresses, not stacks or share links.** Stacks already have a field of their own, and a share link
is a copy that never changes. A setup from the web can only build on other addresses, so it cannot find out what is on your disk,
and its bases lose their commands like any download.

**Too much is an error, not a cut.** A plain merge stops at the limits of a setup. When files are put together out of sight nobody
would notice what is missing, so BootStack refuses and says which limit it was. At most 8 setups can build on each other in a row,
and 32 files can take part.

**A file that builds on others is never replaced in passing.** Saving writes a complete setup, which would cut the tie to the
base. The full-screen app suggests `laptop-complete.json` and says why, and the commands refuse to write over such a file
without `--force`.

**Search forgives spelling, and the web app, the palette and the terminal share it.** "vs code", "libre office" and "node js"
find their app, because spaces, dashes and dots do not count. Names that spelling cannot explain, such as "ms edge", are written
down in the catalog. They only help the search, never an import.

**Advice has to be worth reading.** The plan points out real package conflicts, a system that is set up for a single app and
steps that were forgotten, each with the reason and a fix. Two apps that do the same job are not a problem: people keep two
browsers. Conflicts were collected by asking each package manager in clean containers, not from memory. Something that only
clashes with what the desktops of a distro come with, such as TLP with Fedora's tuned, says so, names the command that makes room,
and can be hidden. No advice leads to
a snap, because that would add a service that runs all the time to save one that does not. Hidden advice stays hidden for that
setup only.

**Services that stay off are one piece of advice, not seven.** "Start all" only starts them. Joining a group such as `docker` is
as good as handing out root, so it is asked for by name.

## Plan and script

**The plan is the source of the script.** The core turns a setup into stages with the exact commands. The web app, `plan` and
the full-screen app show them. A test runs every generated script with recording stand-ins for the package managers and
compares what ran with what the plan promised.

## Generated script

**POSIX `sh`, not bash.** Alpine has no bash, and installing it first would be an extra step that can fail.

**No `set -e`.** One missing package should not cancel the other fifty. Every command's result is checked and recorded, and the
exit code is 1 if anything failed. There is no `|| true` and no disabled ShellCheck rule; tests enforce both.

**Group install first, one by one on failure.** One transaction is faster and resolves better. The fallback finds the culprit.

**Only the functions a script needs.** Unused ones are pruned. What is left still is a few hundred lines, so the header says where
the setup itself starts: `main()` reads as a list, and the web app opens the script there.

**It only adds.** An app taken out of a setup stays installed, and `diff` lists it. Removing packages from a list that is not
complete would sooner or later remove the wrong one. Arch is the exception in the other direction: refreshing its package lists
also upgrades what is installed, because it does not support partial upgrades. The plan and the dry run say so. Versions are not
pinned: you get what the repositories have that day.

**No timestamps.** The same setup always gives the same file, which makes scripts comparable and tests exact.

**Services are never enabled behind your back.** Starting Docker, or adding a user to its root-equivalent group, is a decision.
It is one click in the plan, it says what it means, and it shows up in the dry run. Without that step, the script only
mentions the command at the end.

**Known services have one name.** `docker`, `ssh` or `postgresql` become the right unit on each distro, taken from the real
packages. Anything else is used as written.

**`--yes` never waits.** Git would ask for a password or whether to trust a host. With `--yes` nobody is there to answer, so it
fails at once, the report says so, and the next step runs. Without it, the question gets the terminal.

**Dotfiles do not overwrite a file, except with chezmoi.** stow and a bare checkout stop when something is in the way, and the
script says so. chezmoi replaces files that differ, which is how it is meant to work, so the plan warns about it.

**Package managers write to the log, not over the screen.** A terminal shows one live line per command, and the last lines of
the output when something fails. `--verbose` brings everything back. The log goes to `~/.local/state/bootstack` with
permissions for its owner only.

**AUR packages are refused as root.** `makepkg` does not run as root, and working around that is unsafe.

**Run the script as yourself, not with sudo.** It asks for root when it needs it. Started with sudo, dotfiles, your own commands
and installers for `~/.local` would land in root's home, so a setup that has any of those stops and says so.

**On Arch the script answers the question about drivers.** Several packages offer Vulkan, and when nobody is there to choose,
pacman takes the first, which is NVIDIA's. The script looks at the graphics cards and adds the drivers that fit, and the headers
of every installed kernel when a package builds a module. One line says what was added.

**A vendor that does not know the release gets asked for its base.** Kali calls itself `kali-rolling`, and an entry with that name
would break every `apt update` from then on. The script checks which name the vendor has before it writes anything, and leaves
the repository out when there is none. Entries that are commented out or switched off do not count as configured.

**The branch in the setup is the branch you get.** When a repository with your dotfiles is there on another branch, the script
changes to it. Git refuses when that would cost uncommitted work, and the report says so.

**Install scripts are downloaded first, then run.** A dropped connection cannot run half an installer. They are the last resort
in the default order and are always labeled.

**Commands run from files and stdin only.** A setup may hold your own commands, but links and downloads lose them, with a
notice. So do dotfiles applied with chezmoi, which runs the scripts in the repository right away. A link that runs commands as
root would be an attack, and nobody reads links. Repository addresses with a password in them are refused. Custom packages
accept only a strict alphabet for names, and all text is quoted.

**The runtime is written in `runtime.sh`** and turned into a TypeScript module, so it gets real shell tooling and still loads
in the browser. A test fails when the two differ.

## Landing page

**The page is one object.** The catalog is a keyboard with one key per app. The keys somebody presses leave it, land on rails by
source, get the real commands in front of them, and end as a small keyboard whose Enter key is the way to the builder. The
animation explains the product, so each step needs one title and one sentence. It replaced a wall of colored squares that
nobody knew they could press, and six sections about features.

**The page is signed with a keyboard, too.** After Enter the camera goes on to one last keyboard, where the penguin types the name of
the author and the contacts are the keys of the last row. Its letters have the colors of the sources without meaning them: no app is
near them, and by then the color of a key has said what it had to. The letters go down under a pointer and under the same keys of a
real keyboard. Phones and people who want less motion see the same keyboard from above.

**three.js is back, for the landing page only.** It is loaded after the text, never asked for by those who want less motion or
less data, and never by a machine without a graphics card. Everything it shows exists in HTML first: the keyboard, the rails and
the Enter key are real, and the scene is drawn over them. What the scene downloads is about 150 KB. It draws only while something
moves, and fewer pixels when the graphics card cannot keep up.

**Phones get the 3D keyboard, but not the 3D story.** On 390 pixels the commands on the rails would be too small to read. There
the story is the HTML version, and scrolling makes the keys fall onto the rails.

**The color of the floor is the distro.** That is why there is no light and dark theme here. The color of a picked key is still
its source, a little brighter than in the builder. Picked keys always land on something dark: on the floor of their own color
some had a contrast of 1.5 to 1.

**The wheel has a speed limit inside the story.** It goes fast, but not past a step before that can be seen. The scroll bar is
hidden for the same reason: the small index on the right says where the story is. Links, Page Down and the Tab key jump as ever.

**Some things on the desk are there for fun.** A penguin, a cup, a stick with the name of the distro. The plan was to show
nothing that does not explain something, and the page was poorer for it. They keep out of the way of keys and texts, and the
penguin points at Enter.

**The commands on the rails are shortened, and the page says so.** The planner does not fit into the page, so the start of each
command is taken from it when the site is built. A test compares them with real plans on every distro.

**English at `/`, Portuguese at `/pt`,** without redirecting anybody. A missing phrase is a type error. The builder speaks English
only, and the Portuguese page says that next to its button. Each language has its own root layout, because only that can set the
language of the document, so a change of language loads a page. The choice of apps survives it in the tab.

**The pictures for shared links are taken from the page** by `scripts/build-og-image.mjs`, on a machine with a graphics card.

## Interface

**The only colors are the sources.** Blue for the distro, cyan for a vendor, green for Flathub, yellow for the AUR, orange for
Snap, red for a script piped from the internet. Everything else is graphite. The accent is ink. Some of these colors are close
for color-blind people, so wherever a source matters for a choice its word is next to the square. The small maps are overviews.
The keyboard of the landing page names the source of a key on hover, focus and tap.

**A source has one name.** The core holds it, with the distro in it where one is known: "Fedora repositories", "Vendor
repository", "Official script". The web app, the CLI and the terminal app all take it from there.

**Two typefaces in the builder, chosen from screenshots of four pairs.** Special Gothic has a width axis, so headlines and interface are one
family. Martian Mono, condensed, keeps package names readable at 11 pixels. The landing page writes in National Park, which looks
engraved into keys, and shares the second one.

**A list, not cards.** 250 apps in rows of 40 pixels can be scanned, walked with `j` and `k`, and compared by source. Cards
showed 12.

**Undo instead of "are you sure?".** Everything takes effect at once and can be undone, up to 200 steps back. A reload forgets
the history, except for the setup that a link replaced.

**A link is a visit until you change it.** Opening somebody's setup leaves your own one saved, and closing the tab brings it
back. The first edit makes the visited setup yours, and Undo returns to the one it replaced. Tabs share one setup, so a change
in one appears in the others.

**What cannot be read is kept.** A saved setup that no longer opens is set aside and offered as a download, with the reason,
instead of being overwritten by the next click.

**An app counts as an app, however many packages it takes.** Docker from its own repository is five packages and one decision.
Custom packages are counted as packages. Only the summary of the script counts names, because that is what the package manager
installs.

**The command palette stays open while you add apps** and closes for everything else. Adding five apps is five searches and
five times Enter.

**The full-screen terminal app is written by hand.** No library, so the CLI stays one file. The state and the drawing are pure
functions, and the tests press keys and read the screen.

**Smooth scrolling stays on the landing page only,** and is off for people who ask for reduced motion. The builder has nested
scroll areas and needs native behavior.

**An app shows its logo, or the one of the project it belongs to, never a picture that only looks alike.** Simple Icons covers 147
apps. Another 92 come from the projects themselves or from open collections, redrawn as one shape;
`scripts/brand-icons/sources.json` says where each one is from. Eleven projects have no logo, ripgrep on purpose, and show their
initials. On the keyboard of the landing page the logos lose their brand colors,
because there the color of a key already says where the app comes from. A logo shows up wherever an app is named in a list or
on a button. The small squares of the setup bar and the map stay plain: at that size a logo is noise.

**Logos are only as exact as a sharp screen can show.** The build rounds them to 1/40 of a unit and draws curves as straight lines
where that is shorter, which halves the file. A browser test compares each one with its original at ten times the size. The file
itself names the authors whose licenses ask for credit.

## What changed from the prototype

Replaced because it was wrong:

- Package names that do not exist or mislead: `firefox` on Debian, `docker` on Fedora, "VS Code" installing VSCodium
- Slack and Obsidian installed twice, from Flatpak *and* Snap, without setting up either
- `ignoreBuildErrors`, which hid type errors from the build

Removed, because it said or promised something untrue:

- "200+ pre-built integrations" with Stripe and AWS, "All systems operational", the pricing section, a code sample from another
  product's template, and links and buttons that led nowhere
- The "leaner, more bare-bones build" banner

The landing now shows data computed from the catalog and the real planner. The four original messages (multi-distro, app
selection, instant script, security), the contribution section and the author's contacts are kept. "Hire me" and "Just chat",
which did nothing, became working contact links.

Removed for other reasons:

- The three ASCII canvas animations. They redrew every frame while the page was open and used a fixed black that disappears in
  the dark theme. The hero now shows the product instead
- Instrument Serif, which a CSS mistake kept from ever rendering, and a 4 MB font file
- 50+ unused shadcn/ui components and unused dependencies such as Expo and React Native. All remain in the git history

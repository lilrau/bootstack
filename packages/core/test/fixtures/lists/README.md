# Pasted package lists

Real output of package managers, captured on 2026-12-30 in throwaway containers. Nothing here comes
from a personal machine and no line was written or edited by hand.

Installed first, where the distro has them: `git`, `htop`, `vim`, `neovim`, `ripgrep`, `fd`, `jq`,
`tmux`, `curl`, `firefox`, `zsh`. The capture setup also asked for a few packages, so they show up as
chosen by the user: `bsdutils` (Debian, Ubuntu), `bash` and `util-linux-misc` (Alpine),
`util-linux-script` (Fedora), `util-linux` (AlmaLinux 10), `epel-release` (AlmaLinux).
Debian and Ubuntu also have `cowsay`, plus `nano` installed and then removed without purging, which
leaves one `rc` / `deinstall` row. Firefox was not installed on Ubuntu.

Rolling tags at capture time: `fedora:latest` was Fedora 45, `alpine:latest` was 3.25 (apk-tools
3.0.12), `opensuse/tumbleweed:latest` was snapshot 20261228. The others were Debian 13, Ubuntu 24.04.5 and 26.04.1, AlmaLinux 9.9 and 10.3, and Leap 16.0.

Commands ran with `LC_ALL=C` and no terminal, and only stdout was saved, unless the notes say
otherwise. Files ending in `-tty80` or `-tty160` ran on a pseudo terminal of that width, because
several tools print something different there.

Trimming only drops whole lines. The headers, the packages named above and the unusual rows stay, in
the original order.

| path | exact command | image | trimmed | notes |
| --- | --- | --- | --- | --- |
| `arch/pacman-Qe.txt` | `pacman -Qe` | `archlinux:latest` | nothing |  |
| `arch/pacman-Qqe.txt` | `pacman -Qqe` | `archlinux:latest` | nothing |  |
| `arch/pacman-Q.txt` | `pacman -Q` | `archlinux:latest` | 60 of 376 lines kept |  |
| `arch/pacman-Qm.txt` | `pacman -Qm` | `archlinux:latest` | nothing | `downgrade` and `yay-bin` built from the AUR with makepkg as a normal user |
| `arch/pacman-Qqm.txt` | `pacman -Qqm` | `archlinux:latest` | nothing |  |
| `arch/pacman-Qe-color.txt` | `pacman -Qe --color always` | `archlinux:latest` | nothing | raw bytes from an 80 column terminal: escape sequences and CRLF kept on purpose |
| `debian-13/apt-mark-showmanual.txt` | `apt-mark showmanual` | `debian:13` | nothing |  |
| `debian-13/apt-list-installed.txt` | `apt list --installed 2>/dev/null` | `debian:13` | 80 of 370 lines kept |  |
| `debian-13/apt-list-installed-with-stderr.txt` | `apt list --installed 2>&1` | `debian:13` | 25 of 373 lines kept |  |
| `debian-13/apt-list-manual-installed.txt` | `apt list --manual-installed` | `debian:13` | nothing | stdout only; the CLI warning went to stderr |
| `debian-13/dpkg-get-selections.txt` | `dpkg --get-selections` | `debian:13` | 80 of 370 lines kept |  |
| `debian-13/dpkg-l.txt` | `dpkg -l` | `debian:13` | 80 of 375 lines kept |  |
| `ubuntu-24.04/apt-mark-showmanual.txt` | `apt-mark showmanual` | `ubuntu:24.04` | nothing |  |
| `ubuntu-24.04/apt-list-installed.txt` | `apt list --installed 2>/dev/null` | `ubuntu:24.04` | 80 of 195 lines kept |  |
| `ubuntu-24.04/apt-list-installed-with-stderr.txt` | `apt list --installed 2>&1` | `ubuntu:24.04` | 25 of 198 lines kept |  |
| `ubuntu-24.04/apt-list-manual-installed.txt` | `apt list --manual-installed` | `ubuntu:24.04` | nothing | stdout only; the CLI warning went to stderr |
| `ubuntu-24.04/dpkg-get-selections.txt` | `dpkg --get-selections` | `ubuntu:24.04` | 80 of 195 lines kept |  |
| `ubuntu-24.04/dpkg-l.txt` | `dpkg -l` | `ubuntu:24.04` | 80 of 200 lines kept |  |
| `ubuntu-26.04/apt-mark-showmanual.txt` | `apt-mark showmanual` | `ubuntu:26.04` | nothing |  |
| `ubuntu-26.04/apt-list-installed.txt` | `apt list --installed 2>/dev/null` | `ubuntu:26.04` | 80 of 196 lines kept |  |
| `ubuntu-26.04/apt-list-installed-with-stderr.txt` | `apt list --installed 2>&1` | `ubuntu:26.04` | 25 of 199 lines kept |  |
| `ubuntu-26.04/apt-list-manual-installed.txt` | `apt list --manual-installed` | `ubuntu:26.04` | nothing | stdout only; the CLI warning went to stderr |
| `ubuntu-26.04/dpkg-get-selections.txt` | `dpkg --get-selections` | `ubuntu:26.04` | 80 of 196 lines kept |  |
| `ubuntu-26.04/dpkg-l.txt` | `dpkg -l` | `ubuntu:26.04` | 80 of 201 lines kept |  |
| `debian-13/apt-mark-showmanual-i386.txt` | `apt-mark showmanual` | `debian:13` | nothing | after `dpkg --add-architecture i386`, installing `libgcc-s1:i386` and `apt-mark hold git` |
| `debian-13/apt-list-manual-installed-i386.txt` | `apt list --manual-installed 2>/dev/null` | `debian:13` | nothing | after `dpkg --add-architecture i386`, installing `libgcc-s1:i386` and `apt-mark hold git` |
| `debian-13/dpkg-get-selections-i386.txt` | `dpkg --get-selections` | `debian:13` | 40 of 142 lines kept | after `dpkg --add-architecture i386`, installing `libgcc-s1:i386` and `apt-mark hold git` |
| `debian-13/dpkg-l-i386.txt` | `dpkg -l` | `debian:13` | 40 of 147 lines kept | after `dpkg --add-architecture i386`, installing `libgcc-s1:i386` and `apt-mark hold git` |
| `fedora/dnf-repoquery-userinstalled.txt` | `dnf repoquery --userinstalled` | `fedora:latest` | nothing |  |
| `fedora/dnf-list-installed.txt` | `dnf list --installed` | `fedora:latest` | 80 of 569 lines kept |  |
| `fedora/dnf-list-installed-tty80.txt` | `dnf list --installed` | `fedora:latest` | 40 of 569 lines kept | escape sequences and carriage returns removed; 80 column terminal |
| `fedora/dnf-list-installed-tty80-ansi.txt` | `dnf list --installed` | `fedora:latest` | nothing | raw bytes from an 80 column terminal: escape sequences and CRLF kept on purpose; second container with only `git`, `zsh`, `util-linux-script` and `google-noto-sans-cjk-fonts` added, UTF-8 locale |
| `fedora/rpm-qa.txt` | `rpm -qa` | `fedora:latest` | 80 of 569 lines kept |  |
| `almalinux-9/dnf-repoquery-userinstalled.txt` | `dnf repoquery --userinstalled` | `almalinux:9` | nothing |  |
| `almalinux-9/dnf-list-installed.txt` | `dnf list installed` | `almalinux:9` | 80 of 450 lines kept |  |
| `almalinux-9/dnf-history-userinstalled.txt` | `dnf history userinstalled` | `almalinux:9` | nothing |  |
| `almalinux-9/rpm-qa.txt` | `rpm -qa` | `almalinux:9` | 80 of 451 lines kept |  |
| `almalinux-10/dnf-repoquery-userinstalled.txt` | `dnf repoquery --userinstalled` | `almalinux:10` | nothing |  |
| `almalinux-10/dnf-list-installed.txt` | `dnf list installed` | `almalinux:10` | 80 of 483 lines kept |  |
| `almalinux-10/dnf-history-userinstalled.txt` | `dnf history userinstalled` | `almalinux:10` | nothing |  |
| `almalinux-10/rpm-qa.txt` | `rpm -qa` | `almalinux:10` | 80 of 484 lines kept |  |
| `almalinux-9/dnf-list-installed-tty80.txt` | `dnf list installed` | `almalinux:9` | 80 of 632 lines kept | escape sequences and carriage returns removed; 80 column terminal, rows wrap; second container with `git`, `zsh`, `java-21-openjdk-devel`, `google-noto-sans-cjk-ttc-fonts` and `gnome-shell-extension-top-icons` requested, UTF-8 locale |
| `opensuse-tumbleweed/zypper-search-i.txt` | `zypper search -i` | `opensuse/tumbleweed:latest` | 80 of 438 lines kept | `zypper se -i` printed the same bytes |
| `opensuse-tumbleweed/zypper-packages-userinstalled.txt` | `zypper packages --userinstalled` | `opensuse/tumbleweed:latest` | nothing |  |
| `opensuse-tumbleweed/zypper-search-i-tty80.txt` | `zypper se -i` | `opensuse/tumbleweed:latest` | 40 of 438 lines kept | escape sequences and carriage returns removed; 80 column terminal, summaries cut with `->` |
| `opensuse-leap-16/zypper-search-i.txt` | `zypper search -i` | `opensuse/leap:16.0` | 80 of 599 lines kept | `zypper se -i` printed the same bytes |
| `opensuse-leap-16/zypper-packages-userinstalled.txt` | `zypper packages --userinstalled` | `opensuse/leap:16.0` | nothing |  |
| `opensuse-leap-16/zypper-search-i-tty80.txt` | `zypper se -i` | `opensuse/leap:16.0` | 40 of 599 lines kept | escape sequences and carriage returns removed; 80 column terminal, summaries cut with `->` |
| `opensuse-leap-16/zypper-packages-installed-only.txt` | `zypper packages --installed-only` | `opensuse/leap:16.0` | 90 of 781 lines kept | has `v` rows and repeated names |
| `alpine/etc-apk-world.txt` | `cat /etc/apk/world` | `alpine:latest` | nothing |  |
| `alpine/apk-info.txt` | `apk info` | `alpine:latest` | nothing |  |
| `alpine/apk-list-installed.txt` | `apk list --installed` | `alpine:latest` | 60 of 201 lines kept |  |
| `alpine/etc-apk-world-constraints.txt` | `cat /etc/apk/world` | `alpine:latest` | nothing | second container after `apk add git "jq>1" "htop~3" ripgrep@pinned`, `apk add --virtual .build-deps tree` and `apk add "!nano"` |
| `flatpak/flatpak-list.txt` | `flatpak list` | `debian:13` | nothing |  |
| `flatpak/flatpak-list-tty80.txt` | `flatpak list` | `debian:13` | nothing | escape sequences and carriage returns removed; 80 column terminal, UTF-8 locale |
| `flatpak/flatpak-list-app.txt` | `flatpak list --app` | `debian:13` | nothing |  |
| `flatpak/flatpak-list-app-tty80.txt` | `flatpak list --app` | `debian:13` | nothing | escape sequences and carriage returns removed; 80 column terminal, UTF-8 locale |
| `flatpak/flatpak-list-app-columns-application.txt` | `flatpak list --app --columns=application` | `debian:13` | nothing |  |
| `flatpak/flatpak-list-app-columns-application-tty80.txt` | `flatpak list --app --columns=application` | `debian:13` | nothing | escape sequences and carriage returns removed; 80 column terminal, UTF-8 locale |
| `flatpak/flatpak-list-columns-name-application.txt` | `flatpak list --columns=name,application` | `debian:13` | nothing |  |
| `flatpak/flatpak-list-columns-name-application-tty80.txt` | `flatpak list --columns=name,application` | `debian:13` | nothing | escape sequences and carriage returns removed; 80 column terminal, UTF-8 locale |
| `flatpak/flatpak-list-tty160.txt` | `flatpak list` | `debian:13` | nothing | escape sequences and carriage returns removed; 160 column terminal, UTF-8 locale |

Not here:

- `dnf history userinstalled` on Fedora: dnf5 5.4.6.0 exits with code 2 and
  `Unknown argument "userinstalled" for command "history"`.
- `snap list`: snapd does not run in these containers.

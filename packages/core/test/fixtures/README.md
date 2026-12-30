# Package manager output

Captured from the official container images (`debian:13`, `ubuntu:24.04`, `fedora`, `almalinux:9`,
`opensuse/tumbleweed`, `alpine`, `archlinux`) after installing `git`, `ripgrep`, `fd`, `cowsay` or `tree`:

- `os-release` in every folder
- `debian/apt-manual.txt`, `debian/dpkg.txt`, `fedora/dnf.txt` (dnf5), `rhel/dnf.txt` (dnf4),
  `opensuse/zypper.txt`, `alpine/world`, `arch/pacman-native.txt`

Written by hand in the format of the real commands, because they need a desktop or systemd:

- `flatpak.txt`, `snap.txt`, `arch/pacman-foreign.txt`
- `ubuntu/*.txt` are copies of the Debian lists

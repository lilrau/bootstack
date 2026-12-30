#!/usr/bin/env bash
# Dumps the real package index of every supported distro release into a cache
# directory, one "name version repo" line per package. Needs Docker + network.
#
# Usage: scripts/catalog/dump-indexes.sh <output-dir>
set -uo pipefail

out="${1:?usage: dump-indexes.sh <output-dir>}"
mkdir -p "$out"

# dump <label> <image> <command run inside the container>
dump() {
  local label="$1" image="$2" script="$3"
  if timeout 280 docker run --rm "$image" sh -c "$script" >"$out/$label.raw" 2>"$out/$label.err"; then
    sort -u "$out/$label.raw" >"$out/$label.txt"
    printf '%-14s %6d packages\n' "$label" "$(wc -l <"$out/$label.txt")"
  else
    printf '%-14s FAILED (see %s)\n' "$label" "$out/$label.err" >&2
    return 1
  fi
  rm -f "$out/$label.raw"
}

# shellcheck disable=SC2016 # expanded inside the container, not here
apt_dump='apt-get update -qq >&2 && apt-cache dumpavail | awk "/^Package:/{p=\$2}/^Version:/{v=\$2}/^Section:/{print p,v,\$2}"'
debian_components='sed -i "s/^Components: main\$/Components: main contrib non-free non-free-firmware/" /etc/apt/sources.list.d/debian.sources'
# shellcheck disable=SC2016
rpmfusion='v=$(rpm -E %fedora); dnf install -y -q https://mirrors.rpmfusion.org/free/fedora/rpmfusion-free-release-$v.noarch.rpm https://mirrors.rpmfusion.org/nonfree/fedora/rpmfusion-nonfree-release-$v.noarch.rpm >&2'
dnf_dump='dnf repoquery -q --qf "%{name} %{version} %{repoid}\n"'
epel='dnf install -y -q epel-release dnf-plugins-core >&2 && dnf config-manager --set-enabled crb >&2'
zypper_dump='zypper -n ref >&2 && zypper -n --no-refresh se -s -t package | sed "1,/^---/d" | tr -d " " | cut -d"|" -f2,4,6 | tr "|" " "'

pids=()
dump debian-12 debian:12 "$debian_components; $apt_dump" & pids+=($!)
dump debian-13 debian:13 "$debian_components; $apt_dump" & pids+=($!)
dump ubuntu-24.04 ubuntu:24.04 "$apt_dump" & pids+=($!)
dump ubuntu-26.04 ubuntu:26.04 "$apt_dump" & pids+=($!)
dump arch archlinux:latest 'printf "[multilib]\nInclude = /etc/pacman.d/mirrorlist\n" >>/etc/pacman.conf; pacman -Sy >&2 && pacman -Sl | awk "{print \$2,\$3,\$1}"' & pids+=($!)
dump fedora fedora:latest "$rpmfusion && $dnf_dump" & pids+=($!)
dump rhel-9 almalinux:9 "$epel && $dnf_dump" & pids+=($!)
dump rhel-10 almalinux:10 "$epel && $dnf_dump" & pids+=($!)
dump opensuse-tumbleweed opensuse/tumbleweed "$zypper_dump" & pids+=($!)
dump opensuse-leap-16 opensuse/leap:16.0 "$zypper_dump" & pids+=($!)
dump alpine alpine:latest 'apk update >&2 && apk search -a | sed -E "s/-([0-9][^-]*-r[0-9]+)\$/ \1/"' & pids+=($!)

status=0
for pid in "${pids[@]}"; do wait "$pid" || status=1; done
exit "$status"

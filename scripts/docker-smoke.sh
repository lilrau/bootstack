#!/usr/bin/env bash
# Runs generated scripts for real, in clean containers of every supported distro.
#
#   scripts/docker-smoke.sh            all distros
#   scripts/docker-smoke.sh arch rhel  only these
#   SMOKE_LIMIT=900 scripts/docker-smoke.sh   more seconds per distro, for a slow connection
#
# Each container dry-runs a broad setup, installs a small one twice, and checks
# the exit codes: 1 the first time (one package does not exist on purpose), then
# 1 again with everything else reported as present, then 0 without it. After that
# it runs a setup made of steps, twice, and looks at what they left behind.
# Services are out of reach: nothing runs an init system in a container.
set -euo pipefail

cd "$(dirname "$0")/.."
readonly CLI=packages/cli/dist/bootstack.mjs
declare -rA IMAGES=(
  [debian]=debian:13
  [ubuntu]=ubuntu:24.04
  [arch]=archlinux:latest
  [fedora]=fedora:latest
  [rhel]=almalinux:9
  [opensuse]=opensuse/tumbleweed:latest
  [alpine]=alpine:latest
)
readonly LIMIT=${SMOKE_LIMIT:-300}

distros=("$@")
if [ ${#distros[@]} -eq 0 ]; then distros=("${!IMAGES[@]}"); fi
[ -f "$CLI" ] || { echo "Run pnpm build:cli first" >&2; exit 2; }
work=$(mktemp -d)
# A container outlives the client that started it, so each one has a name to stop it by.
readonly NAME=bootstack-smoke-$$
cleanup() {
  for distro in "${distros[@]}"; do docker rm --force "$NAME-$distro" >/dev/null 2>&1 || true; done
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

cat >"$work/broken.json" <<'JSON'
{ "version": 1, "name": "Smoke", "distro": "debian",
  "apps": [{ "id": "tree" }, { "id": "jq" }, { "id": "uv", "source": "script" }],
  "custom": [{ "manager": "native", "name": "bootstack-no-such-package" }] }
JSON
cat >"$work/good.json" <<'JSON'
{ "version": 1, "name": "Smoke", "distro": "debian",
  "apps": [{ "id": "tree" }, { "id": "jq" }, { "id": "uv", "source": "script" }] }
JSON

cat >"$work/steps.json" <<'JSON'
{ "version": 1, "name": "Smoke steps", "distro": "debian",
  "apps": [{ "id": "zsh" }],
  "steps": [
    { "type": "group", "name": "smokers" },
    { "type": "shell", "shell": "zsh" },
    { "type": "dotfiles", "repo": "https://dots.test/you/dotfiles", "method": "stow", "packages": ["smoke"] },
    { "type": "command", "name": "Leave a mark", "run": "echo once >> \"$HOME/mark\"", "unless": "test -e \"$HOME/mark\"" }
  ] }
JSON
# The dotfiles come from a repository on this disk, under the address in the setup.
mkdir -p "$work/dotfiles/smoke"
echo 'export SMOKE=linked' >"$work/dotfiles/smoke/.smokerc"
git -C "$work/dotfiles" init --quiet --initial-branch main
git -C "$work/dotfiles" add .
git -C "$work/dotfiles" -c user.name=smoke -c user.email=smoke@dots.test -c commit.gpgsign=false commit --quiet --message dotfiles

# Runs inside the container.
cat >"$work/check.sh" <<'SH'
set -u
expect() {
  want=$1
  text=$2
  shift 2
  got=0
  output=$("$@" 2>&1) || got=$?
  if [ "$got" -ne "$want" ] || ! printf '%s\n' "$output" | grep -Eq "$text"; then
    printf '%s\n' "$output"
    echo "FAILED: $* -> exit $got, wanted $want and /$text/"
    exit 1
  fi
}
# AUR packages cannot be built as root, which is what a container runs as. The
# script has to say so and still plan everything else.
if [ "$1" = arch ]; then
  expect 1 'cannot be built as root' sh /smoke/preset.sh --dry-run
else
  expect 0 'nothing was changed' sh /smoke/preset.sh --dry-run
fi
expect 0 'nothing was changed' sh /smoke/good.sh --dry-run
if command -v tree >/dev/null && command -v jq >/dev/null; then echo 'the dry run installed something'; exit 1; fi
expect 1 'bootstack-no-such-package' sh /smoke/broken.sh --yes
command -v tree >/dev/null && command -v jq >/dev/null && [ -x "$HOME/.local/bin/uv" ] || { echo 'packages are missing'; exit 1; }
expect 1 'Already present: +3' sh /smoke/broken.sh --yes --skip-refresh
expect 0 'Already present: +3' sh /smoke/good.sh --yes --skip-refresh

groupadd smokers 2>/dev/null || addgroup smokers
# Git only needs this to find the test repository.
printf '[url "/smoke/dotfiles"]\n\tinsteadOf = https://dots.test/you/dotfiles\n[safe]\n\tdirectory = *\n' >"$HOME/.gitconfig"
expect 0 'nothing was changed' sh /smoke/steps.sh --dry-run
if [ -e "$HOME/.smokerc" ] || [ -e "$HOME/mark" ]; then echo 'the dry run changed the home folder'; exit 1; fi
expect 0 'Summary' sh /smoke/steps.sh --yes --skip-refresh
grep -q '^root:.*zsh$' /etc/passwd || { echo 'the login shell is still the old one'; exit 1; }
[ -L "$HOME/.smokerc" ] && grep -q linked "$HOME/.smokerc" || { echo 'the dotfiles are not linked'; exit 1; }
grep '^smokers:' /etc/group | grep -q root || { echo 'the group was not joined'; exit 1; }
[ "$(cat "$HOME/mark")" = once ] || { echo 'the command did not run'; exit 1; }
expect 0 'Steps done: +0, 4 already in place' sh /smoke/steps.sh --yes --skip-refresh
[ "$(cat "$HOME/mark")" = once ] || { echo 'the command ran twice'; exit 1; }
ls "$HOME"/.local/state/bootstack/*.log >/dev/null 2>&1 || { echo 'there is no log'; exit 1; }
SH

smoke() {
  local distro=$1 folder=$work/$1
  mkdir "$folder"
  cp -R "$work/check.sh" "$work/dotfiles" "$folder/"
  node "$CLI" generate full-stack --distro "$distro" >"$folder/preset.sh"
  node "$CLI" generate "$work/broken.json" --distro "$distro" >"$folder/broken.sh"
  node "$CLI" generate "$work/good.json" --distro "$distro" >"$folder/good.sh"
  node "$CLI" generate "$work/steps.json" --distro "$distro" >"$folder/steps.sh"
  local got=0
  timeout "$LIMIT" docker run --rm --name "$NAME-$distro" -v "$folder:/smoke:ro" "${IMAGES[$distro]}" sh /smoke/check.sh "$distro" || got=$?
  if [ "$got" -eq 124 ]; then echo "Stopped after $LIMIT seconds. On a slow connection, set SMOKE_LIMIT higher"; fi
  return "$got"
}

declare -A jobs
for distro in "${distros[@]}"; do
  [ -n "${IMAGES[$distro]:-}" ] || { echo "Unknown distro: $distro" >&2; exit 2; }
  smoke "$distro" >"$work/$distro.log" 2>&1 &
  jobs[$distro]=$!
done

status=0
for distro in "${distros[@]}"; do
  if wait "${jobs[$distro]}"; then
    echo "ok    $distro (${IMAGES[$distro]})"
  else
    status=1
    echo "FAIL  $distro (${IMAGES[$distro]})"
    tail -40 "$work/$distro.log" | sed 's/^/      /'
  fi
done
exit "$status"

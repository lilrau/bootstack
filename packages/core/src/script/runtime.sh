#!/bin/sh
# BootStack script runtime. The generator copies the sections a setup needs into
# the script it writes, so users only ever read code that can actually run.
#
# Sections start with "#: name". Everything is POSIX sh: Alpine has no bash on a
# fresh install. After editing, run: node scripts/build-runtime.mjs

#: base
DRY_RUN=0
ASSUME_YES=0
FORCE=0
SKIP_REFRESH=0
VERBOSE=0
REPORT_FILE=''
LOG_FILE=auto
SUDO=''
WORK_DIR=''
KEEPALIVE_PID=''
RESULTS=''
N_INSTALLED=0
N_PRESENT=0
N_FAILED=0
N_STEPS=0
N_STEPS_PRESENT=0
STAGE=0
# 1 from the moment something can change.
STARTED_WORK=0
LIVE=0
LIVE_WIDTH=72
WRAP=0
GROUPED=0
STARTED=$(date +%s)
CR=$(printf '\r')
# Comes before the exit status in what show_output reads.
MARK=$(printf '\036exit ')

# Debian leaves these out for regular users, but usermod and others live there.
PATH=$PATH:/usr/local/sbin:/usr/sbin:/sbin
# cloud-init and some services start scripts without a home.
if [ -z "${HOME:-}" ]; then
  HOME=$(grep "^[^:]*:[^:]*:$(id -u):" /etc/passwd | head -n 1 | cut -d : -f 6)
  export HOME
fi

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-dumb}" != dumb ]; then
  BOLD=$(printf '\033[1m')
  DIM=$(printf '\033[2m')
  RED=$(printf '\033[31m')
  GREEN=$(printf '\033[32m')
  YELLOW=$(printf '\033[33m')
  BLUE=$(printf '\033[34m')
  MAGENTA=$(printf '\033[35m')
  CYAN=$(printf '\033[36m')
  RESET=$(printf '\033[0m')
else
  BOLD='' DIM='' RED='' GREEN='' YELLOW='' BLUE='' MAGENTA='' CYAN='' RESET=''
fi
case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in
  *[Uu][Tt][Ff]8* | *[Uu][Tt][Ff]-8*) CELL='■' OK='✓' SAME='·' BAD='✗' BAR='│' ;;
  *) CELL='#' OK='+' SAME='=' BAD='x' BAR='|' ;;
esac

# The same color per source as in the web app and the CLI.
source_color() {
  case $1 in
    vendor) printf '%s' "$CYAN" ;;
    flatpak) printf '%s' "$GREEN" ;;
    aur) printf '%s' "$YELLOW" ;;
    snap) printf '%s' "$MAGENTA" ;;
    script) printf '%s' "$RED" ;;
    setup) printf '%s' "$BOLD" ;;
    *) printf '%s' "$BLUE" ;;
  esac
}

# stage <source> <title>
stage() {
  STAGE=$((STAGE + 1))
  printf '\n%s%s%s %s%s%s %s%s/%s%s\n' "$(source_color "$1")" "$CELL" "$RESET" "$BOLD" "$2" "$RESET" "$DIM" "$STAGE" "$STAGES" "$RESET"
  log_line "== $STAGE/$STAGES $2"
}
step() {
  printf '  %s\n' "$*"
  log_line "-- $*"
}
# On a terminal, long text breaks between words. In a pipe a message stays on one line,
# and so does text in other alphabets: fold counts bytes and would cut a letter in half.
# print_text <color> <mark> <text>
print_text() {
  text_folds=$WRAP
  case $3 in *[!\ -~]*) text_folds=0 ;; esac
  if [ "$text_folds" -eq 0 ]; then
    printf '    %s%s%s%s\n' "$1" "$2" "$3" "$RESET"
    return
  fi
  printf '%s' "$3" | fold -s -w "$LIVE_WIDTH" | {
    text_mark=$2
    while IFS= read -r text_line || [ -n "$text_line" ]; do
      printf '    %s%s%s%s\n' "$1" "$text_mark" "$text_line" "$RESET"
      text_mark='  '
    done
  }
}
info() { print_text "$DIM" '' "$*"; }
good() { printf '    %s%s%s %s\n' "$GREEN" "$OK" "$RESET" "$*"; }
same() { printf '    %s%s %s%s\n' "$DIM" "$SAME" "$*" "$RESET"; }
warn() {
  print_text "$YELLOW" '! ' "$*" >&2
  log_line "! $*"
}
die() {
  die_code=$1
  shift
  if [ "$WRAP" -eq 1 ]; then
    printf 'error: %s\n' "$*" | fold -s -w "$LIVE_WIDTH" | sed "1s/^error:/$RED&$RESET/"
  else
    printf 'error: %s\n' "$*"
  fi >&2
  log_line "error: $*"
  exit "$die_code"
}
have() { command -v "$1" >/dev/null 2>&1; }

log_line() {
  case $LOG_FILE in '' | auto) return 0 ;; esac
  if { printf '%s\n' "$*" >>"$LOG_FILE"; } 2>/dev/null; then return 0; fi
  # A full disk ends the log, not the setup.
  LOG_FILE='' LIVE=0
  warn "The log can no longer be written. Continuing without one."
}

# Prints arguments so the line can be pasted back into a shell.
quote_args() {
  for quoted in "$@"; do
    case $quoted in
      '' | *[!A-Za-z0-9_@%+=:,./-]*) printf " '%s'" "$(printf '%s' "$quoted" | sed "s/'/'\\\\''/g")" ;;
      *) printf ' %s' "$quoted" ;;
    esac
  done
}

# Every command that changes the system goes through run or as_root.
run() {
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '    %s[dry-run]%s%s\n' "$DIM" "$RESET" "$(quote_args "$@")"
    return 0
  fi
  log_line "\$$(quote_args "$@")"
  if [ -z "$LOG_FILE" ]; then
    printf '    $%s\n' "$(quote_args "$@")"
    "$@"
    return
  fi
  if [ "$LIVE" -eq 0 ]; then printf '    $%s\n' "$(quote_args "$@")"; fi
  log_start=$(wc -l <"$LOG_FILE")
  # POSIX sh has no pipefail, so the exit status is the last line of the output.
  # A question without a line of its own would stay invisible, so there is no input to wait for.
  {
    trap : HUP INT TERM
    "$@" </dev/null 2>&1
    printf '%s%s\n' "$MARK" "$?"
  } | show_output
  run_status=$?
  if [ "$run_status" -ne 0 ]; then
    if [ "$LIVE" -eq 1 ]; then
      # Only what this command printed, so the reason is on screen and not just in the log.
      tail -n "+$((log_start + 1))" "$LOG_FILE" | tail -n 8 | fold_lines | sed "s/^/    $BAR /"
    fi
    log_line "-> exit $run_status"
  fi
  return "$run_status"
}
as_root() {
  if [ -n "$SUDO" ]; then run "$SUDO" "$@"; else run "$@"; fi
}

# For commands that ask questions: they get the terminal to themselves.
run_attached() {
  if [ "$DRY_RUN" -eq 1 ]; then
    run "$@"
    return
  fi
  log_line "\$$(quote_args "$@") (interactive, output not logged)"
  "$@"
}

# fold counts bytes and would cut a letter of another alphabet in half, so those lines stay whole.
fold_lines() {
  while IFS= read -r fold_line || [ -n "$fold_line" ]; do
    case $fold_line in
      *[!\ -~]*) printf '%s\n' "$fold_line" ;;
      *) printf '%s\n' "$fold_line" | fold -s -w "$LIVE_WIDTH" ;;
    esac
  done
}

# A line that wraps could not be erased again. The shell may count bytes, so text in other
# alphabets is left to sed, and gets half the width because its letters may take two columns.
live_line() {
  live_half=$((LIVE_WIDTH / 2))
  case $1 in
    *[!\ -~]*)
      if [ "${#1}" -gt "$live_half" ]; then
        printf '%s' "$1" | sed "s/^\\(.\\{$live_half\\}\\).*/\\1/"
      else
        printf '%s' "$1"
      fi
      ;;
    *) printf '%.*s' "$LIVE_WIDTH" "$1" ;;
  esac
}

# Copies a command's output to the log and returns its exit status. On a terminal
# only the latest line shows, and it disappears when the command is done.
show_output() {
  # Ctrl+C is for the command. If its reader died too, a broken pipe would kill a
  # package manager that is still cleaning up.
  trap '' HUP INT TERM
  output_status=''
  # Stops at the mark, because a daemon the command started may keep the pipe open.
  while [ -z "$output_status" ] && { IFS= read -r output_line || [ -n "$output_line" ]; }; do
    case $output_line in
      *"$MARK"*)
        output_status=${output_line##*"$MARK"}
        output_line=${output_line%"$MARK"*}
        if [ -z "$output_line" ]; then break; fi
        ;;
    esac
    # dpkg writes to a terminal of its own, where every line ends in CR LF.
    output_line=${output_line%"$CR"}
    { printf '%s\n' "$output_line" >>"$LOG_FILE"; } 2>/dev/null
    if [ "$LIVE" -eq 1 ]; then
      printf '\r\033[K    %s%s%s' "$DIM" "$(live_line "${output_line##*"$CR"}")" "$RESET"
    else
      printf '%s\n' "$output_line"
    fi
  done
  if [ "$LIVE" -eq 1 ]; then printf '\r\033[K'; fi
  return "${output_status:-1}"
}

measure_terminal() {
  if [ ! -t 1 ] || [ "${TERM:-dumb}" = dumb ]; then return 0; fi
  WRAP=1
  terminal_size=$(stty size 2>/dev/null </dev/tty) || terminal_size='24 80'
  LIVE_WIDTH=$((${terminal_size#* } - 6))
  if [ "$LIVE_WIDTH" -lt 20 ]; then LIVE_WIDTH=72; fi
  if [ "$LIVE_WIDTH" -gt 200 ]; then LIVE_WIDTH=200; fi
}

start_log() {
  measure_terminal
  # Found out now, and not after an hour of installing.
  if [ -n "$REPORT_FILE" ] && ! (: >>"$REPORT_FILE") 2>/dev/null; then die 2 "Could not write $REPORT_FILE."; fi
  if [ "$DRY_RUN" -eq 1 ]; then LOG_FILE=''; fi
  if [ "$LOG_FILE" = auto ]; then
    log_folder=${XDG_STATE_HOME:-$HOME/.local/state}/bootstack
    LOG_FILE=$log_folder/$TARGET-$(date +%Y%m%d-%H%M%S).log
    if ! mkdir -p "$log_folder" 2>/dev/null; then LOG_FILE=''; fi
  fi
  # Some commands run from another folder.
  case $LOG_FILE in '' | /*) ;; *) LOG_FILE=$PWD/$LOG_FILE ;; esac
  if [ -n "$LOG_FILE" ] && { { [ -e "$LOG_FILE" ] && [ ! -f "$LOG_FILE" ]; } || ! (umask 077 && : >>"$LOG_FILE") 2>/dev/null; }; then
    LOG_FILE=''
    warn "Could not write a log file. Continuing without one."
  fi
  if [ -n "$LOG_FILE" ] && [ "$VERBOSE" -eq 0 ]; then LIVE=$WRAP; fi
  log_line "BootStack setup for $TARGET_NAME (yes=$ASSUME_YES force=$FORCE skip-refresh=$SKIP_REFRESH packages-only=$PACKAGES_ONLY)"
}

# Prints names side by side, wrapped to the terminal.
# print_names <color> <mark> <names>
print_names() {
  if [ -z "$3" ]; then return 0; fi
  printf '%s' "${3# }" | fold -s -w "$LIVE_WIDTH" | {
    names_mark=$2
    while IFS= read -r names_line || [ -n "$names_line" ]; do
      printf '    %s%s%s %s\n' "$1" "$names_mark" "$RESET" "$names_line"
      names_mark=' '
    done
  }
}

# record <installed|planned|present|failed> <source> <package> [detail]
# With GROUPED=1 only failures print, because a list of names follows. What comes
# after the packages has the source "setup", and is counted on its own.
record() {
  case $1:$2 in
    installed:setup | planned:setup) N_STEPS=$((N_STEPS + 1)) ;;
    installed:* | planned:*) N_INSTALLED=$((N_INSTALLED + 1)) ;;
    present:setup) N_STEPS_PRESENT=$((N_STEPS_PRESENT + 1)) ;;
    present:*) N_PRESENT=$((N_PRESENT + 1)) ;;
    failed:*) N_FAILED=$((N_FAILED + 1)) ;;
  esac
  case $1 in
    installed | planned)
      if [ "$1$GROUPED" = installed0 ]; then good "$3"; fi
      ;;
    present)
      if [ "$GROUPED" -eq 0 ]; then same "$3, already there"; fi
      ;;
    failed) print_text "$RED" "$BAD " "$3: ${4:-failed}" >&2 ;;
  esac
  log_line "$1 $2 $3${4:+: $4}"
  RESULTS="$RESULTS$1	$2	$3	${4:-}
"
}

cleanup() {
  # A second Ctrl+C would leave the temporary files behind.
  trap '' HUP INT TERM
  if [ -n "$KEEPALIVE_PID" ]; then kill "$KEEPALIVE_PID" 2>/dev/null; fi
  if [ -n "$WORK_DIR" ]; then rm -rf "$WORK_DIR"; fi
}
interrupted() {
  printf '\n'
  if [ "$STARTED_WORK" -eq 0 ]; then
    info "Cancelled. Nothing was changed."
  else
    warn "Interrupted. Run this again to continue where it stopped."
  fi
  exit 130
}
trap cleanup EXIT
trap interrupted HUP INT TERM

usage() {
  cat <<USAGE
BootStack setup for $TARGET_NAME

Usage: sh $0 [options]

  -n, --dry-run        Show every command without changing the system
  -y, --yes            Do not ask for confirmation
  -f, --force          Run even if the distro or network check fails
  -v, --verbose        Show everything the package managers print
      --packages-only  Leave out what comes after the packages
      --skip-refresh   Do not refresh package lists first
      --log FILE       Write the log to FILE (default: ~/.local/state/bootstack)
      --no-log         Do not write a log, and let commands ask questions
      --report FILE    Write the results to FILE as tab-separated values
  -h, --help           Show this help

Exit codes: 0 done, 1 something failed, 2 wrong usage,
            3 the machine is not ready, 130 cancelled
USAGE
}

parse_args() {
  while [ $# -gt 0 ]; do
    case $1 in
      -n | --dry-run) DRY_RUN=1 ;;
      -y | --yes) ASSUME_YES=1 ;;
      -f | --force) FORCE=1 ;;
      -v | --verbose) VERBOSE=1 ;;
      --packages-only) PACKAGES_ONLY=1 ;;
      --skip-refresh) SKIP_REFRESH=1 ;;
      --no-log) LOG_FILE='' ;;
      --report | --log)
        [ $# -ge 2 ] || die 2 "$1 needs a file name."
        if [ "$1" = --log ]; then LOG_FILE=$2; else REPORT_FILE=$2; fi
        shift
        ;;
      -h | --help)
        usage
        exit 0
        ;;
      *) die 2 "Unknown option: $1 (try --help)" ;;
    esac
    shift
  done
  if [ "$PACKAGES_ONLY" -eq 1 ]; then STAGES=$((STAGES - SETUP_STAGES)); fi
}

# In a dry run problems are reported but do not stop the preview.
not_ready() {
  if [ "$DRY_RUN" -eq 1 ] || [ "$FORCE" -eq 1 ]; then warn "$*"; else die 3 "$* Use --force to continue anyway."; fi
}

check_distro() {
  if [ ! -r /etc/os-release ]; then
    not_ready "Could not identify this system: /etc/os-release is missing."
    return
  fi
  # shellcheck source=/dev/null
  host_ids=$(. /etc/os-release && printf '%s %s' "${ID:-}" "${ID_LIKE:-}")
  # shellcheck source=/dev/null
  host_name=$(. /etc/os-release && printf '%s' "${PRETTY_NAME:-${ID:-unknown}}")
  # shellcheck source=/dev/null
  host_version=$(. /etc/os-release && printf '%s' "${VERSION_ID:-}")
  # Linux Mint has an Ubuntu and a Debian edition, and only ID_LIKE tells them apart.
  if [ "$host_ids" = 'linuxmint debian' ]; then host_ids='lmde debian'; fi
  host_target=''
  for host_id in $host_ids; do
    host_target=$(distro_family "$host_id")
    if [ -n "$host_target" ]; then break; fi
  done
  if [ "$host_target" != "$TARGET" ]; then
    not_ready "This setup is for $TARGET_NAME, but this machine runs $host_name."
    return
  fi
  good "$host_name"
  if is_old_release; then warn "Package names were verified on $TARGET_NAME $TARGET_MIN_VERSION and later. Some may be missing here."; fi
  machine=$(uname -m)
  case $machine in
    x86_64 | amd64) ;;
    *) warn "Package names were verified on x86_64, and this machine is $machine. Some apps are not built for it, most of all from Flathub and from vendors." ;;
  esac
}

# The release name of Debian or Ubuntu that this system is made from.
os_codename() {
  # shellcheck source=/dev/null
  (. /etc/os-release 2>/dev/null && printf '%s' "${UBUNTU_CODENAME:-${DEBIAN_CODENAME:-${VERSION_CODENAME:-}}}")
}

# A derivative of Debian or Ubuntu counts versions its own way, so the name of its base decides.
is_old_release() {
  if [ -z "$TARGET_MIN_VERSION" ]; then return 1; fi
  if [ -n "$TARGET_OLD_CODENAMES" ] && [ "${host_ids%% *}" != "$TARGET" ]; then
    case " $TARGET_OLD_CODENAMES " in *" $(os_codename) "*) return 0 ;; *) return 1 ;; esac
  fi
  case ${host_version%%.*} in '' | *[!0-9]*) return 1 ;; esac
  [ "${host_version%%.*}" -lt "${TARGET_MIN_VERSION%%.*}" ]
}

check_privileges() {
  if [ "$(id -u)" -eq 0 ]; then
    good "Running as root"
    return
  fi
  for tool in sudo doas; do
    if have "$tool"; then
      SUDO=$tool
      break
    fi
  done
  if [ -z "$SUDO" ]; then
    # As root, the steps after the packages would change the account of root.
    if [ "$SETUP_STAGES" -gt 0 ]; then or_root=''; else or_root=', or run this as root'; fi
    if [ "$DRY_RUN" -eq 0 ]; then die 3 "Root access is needed. As root, install sudo and allow $(id -un) to use it$or_root."; fi
    warn "Neither sudo nor doas is installed. The real run would stop here."
    SUDO='sudo'
    return
  fi
  good "Root access through $SUDO"
}

# Asks for the password once, up front, and keeps the sudo session alive so a
# long install does not stop halfway to ask again.
start_privileges() {
  if [ "$DRY_RUN" -eq 1 ] || [ -z "$SUDO" ]; then return; fi
  "$SUDO" true || die 3 "Could not get root access through $SUDO."
  if [ "$SUDO" = sudo ]; then
    while kill -0 "$$" 2>/dev/null; do
      sudo -n true 2>/dev/null || exit
      sleep 50
    done </dev/null >/dev/null 2>&1 &
    KEEPALIVE_PID=$!
  fi
}

# Any answer counts, even "403 Forbidden": some mirrors refuse their front page.
network_reachable() {
  if have curl; then
    curl -sS --max-time 10 -o /dev/null "$NETWORK_URL" 2>/dev/null
  elif have wget; then
    wget -q -T 10 -O /dev/null "$NETWORK_URL" 2>/dev/null || [ $? -eq 8 ]
  else
    network_host=${NETWORK_URL#*://}
    getent hosts "${network_host%%/*}" >/dev/null 2>&1
  fi
}

check_network() {
  if ! have curl && ! have wget && ! have getent; then
    info "Network not checked (no curl, wget or getent)"
    return
  fi
  for network_wait in 1 3 0; do
    if network_reachable; then
      good "Online"
      return
    fi
    # One dropped request is not a missing connection.
    sleep "$network_wait"
  done
  not_ready "Could not reach $NETWORK_URL. Check the internet connection."
}

confirm() {
  if [ "$DRY_RUN" -eq 1 ]; then return; fi
  if [ "$ASSUME_YES" -eq 1 ]; then
    STARTED_WORK=1
    return
  fi
  if ! (: </dev/tty) 2>/dev/null; then die 2 "There is no terminal to ask for confirmation. Pass --yes to run unattended."; fi
  printf '\n%sInstall this setup? [y/N]%s ' "$BOLD" "$RESET"
  read -r answer </dev/tty || answer=''
  case $answer in
    [Yy] | [Yy][Ee][Ss]) STARTED_WORK=1 ;;
    *)
      info "Cancelled. Nothing was changed."
      exit 130
      ;;
  esac
}

# One cell per package, in the color of its source.
print_cells() {
  printf '%s' "$RESULTS" | {
    column=0
    while IFS='	' read -r result source package detail; do
      if [ "$column" -eq 0 ]; then printf '\n    '; fi
      column=$(((column + 1) % 32))
      if [ "$result" = failed ]; then printf '%s%s%s ' "$RED" "$BAD" "$RESET"; else printf '%s%s%s ' "$(source_color "$source")" "$CELL" "$RESET"; fi
    done
  }
  printf '\n\n'
}

# count <label> <value>
count() { info "$(printf '%-18s %s' "$1" "$2")"; }

finish() {
  if [ -n "$REPORT_FILE" ] && ! { printf '%s' "$RESULTS" >"$REPORT_FILE"; } 2>/dev/null; then
    record failed setup report "could not write $REPORT_FILE"
  fi
  elapsed=$(($(date +%s) - STARTED))
  printf '\n%sSummary%s %s%sm %ss%s\n' "$BOLD" "$RESET" "$DIM" "$((elapsed / 60))" "$((elapsed % 60))" "$RESET"
  if [ -n "$RESULTS" ] && [ -t 1 ]; then print_cells; fi
  if [ "$DRY_RUN" -eq 1 ]; then installed_label='To install:' steps_label='Steps to do:'; else installed_label='Installed:' steps_label='Steps done:'; fi
  count "$installed_label" "$N_INSTALLED"
  count 'Already present:' "$N_PRESENT"
  if [ $((N_STEPS + N_STEPS_PRESENT)) -gt 0 ]; then
    if [ "$N_STEPS_PRESENT" -gt 0 ]; then N_STEPS="$N_STEPS, $N_STEPS_PRESENT already in place"; fi
    count "$steps_label" "$N_STEPS"
  fi
  if [ "$UNAVAILABLE_COUNT" -gt 0 ]; then count 'Not available:' "$UNAVAILABLE_COUNT ($UNAVAILABLE)"; fi
  if [ "$N_FAILED" -gt 0 ]; then
    print_text "$RED" '' "$(printf '%-18s %s' 'Failed:' "$N_FAILED")"
    printf '%s' "$RESULTS" | while IFS='	' read -r result source package detail; do
      if [ "$result" = failed ]; then print_text '' '- ' "$package ($source): $detail"; fi
    done
    info "It is safe to run this again: finished steps are skipped."
  fi
  # Not wrapped, so the path stays in one piece.
  if [ -n "$LOG_FILE" ]; then printf '    %s%-18s %s%s\n' "$DIM" 'Log:' "$LOG_FILE" "$RESET"; fi
  if [ "$DRY_RUN" -eq 1 ]; then info "Dry run: nothing was changed."; fi
}

# What is left for you to do, one line each from standard input.
print_notes() {
  printf '\n%s\n' 'Next steps'
  while IFS= read -r note_line; do print_text '' '' "$note_line"; done
}

#: write-file
# Writes a root-owned file, unless it already has exactly this content.
write_root_file() {
  if [ -f "$1" ] && [ "$(cat "$1")" = "$2" ]; then return 0; fi
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '    [dry-run] write %s\n' "$1"
    printf '%s\n' "$2" | sed 's/^/              | /'
    return 0
  fi
  info "Writing $1"
  log_line "write $1"
  file_mode=''
  # A strict umask would leave a new file that only root can read.
  if [ ! -e "$1" ]; then file_mode=0644; fi
  if printf '%s\n' "$2" | ${SUDO:+"$SUDO"} tee "$1" >/dev/null; then
    if [ -n "$file_mode" ]; then ${SUDO:+"$SUDO"} chmod "$file_mode" "$1"; fi
  else
    warn "Could not write $1."
  fi
}

#: apt
native_present() { [ "$(dpkg-query -W -f='${db:Status-Status}' "$1" 2>/dev/null)" = installed ]; }
# The lock timeout matters on first boot, while unattended-upgrades is running.
# Without Pattern-Only a missing "n.no" installs everything that matches it as a
# regular expression. Your own configuration files stay as they are.
native_add() {
  as_root env DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a \
    apt-get -o DPkg::Lock::Timeout=300 -o APT::Cmd::Pattern-Only=true -o Dpkg::Options::=--force-confold install -y "$@"
}
native_refresh() { as_root apt-get -o DPkg::Lock::Timeout=300 update; }

#: pacman
native_present() {
  if pacman -T "$1" >/dev/null 2>&1; then return 0; fi
  # Read once: each look at the package lists takes a moment.
  if [ -z "${ALL_GROUPS:-}" ]; then ALL_GROUPS=$(pacman -Sg 2>/dev/null | tr '\n' ' '); fi
  case " $ALL_GROUPS" in *" $1 "*) ;; *) return 1 ;; esac
  # A group is there once all of its packages are.
  pacman -Sgq "$1" | xargs pacman -T >/dev/null 2>&1
}

# The Vulkan driver of each graphics card in this machine.
vulkan_drivers() {
  for vendor in /sys/class/drm/card*/device/vendor; do
    case $(cat "$vendor" 2>/dev/null) in
      0x1002) echo vulkan-radeon ;;
      0x8086) echo vulkan-intel ;;
      0x1af4) echo vulkan-virtio ;;
      0x10de) if [ -d /sys/module/nvidia ]; then echo nvidia-utils; else echo vulkan-nouveau; fi ;;
    esac
  done | sort -u
}

# Where several packages would do, --noconfirm takes the first. For a Vulkan driver
# that is NVIDIA's, whatever the graphics card. And nothing asks for the kernel
# headers that every -dkms package needs to build its module.
choose_packages() {
  CHOSEN=''
  pulled=" $(pacman -S --needed --noconfirm --print --print-format %n "$@" 2>/dev/null | tr '\n' ' ')"
  case " $*$pulled" in
    *' nvidia'*' nvidia-utils '*) ;;
    *' nvidia-utils '* | *' lib32-nvidia-utils '*)
      drivers=$(vulkan_drivers)
      for driver in ${drivers:-vulkan-swrast}; do
        CHOSEN="$CHOSEN $driver"
        case $pulled in *' lib32-nvidia-utils '*) CHOSEN="$CHOSEN lib32-$driver" ;; esac
      done
      ;;
  esac
  case $pulled in
    *'-dkms '*)
      for kernel in /usr/lib/modules/*/pkgbase; do
        headers=$(cat "$kernel" 2>/dev/null)-headers
        if pacman -Si "$headers" >/dev/null 2>&1; then CHOSEN="$CHOSEN $headers"; fi
      done
      ;;
  esac
  if [ -n "$CHOSEN" ]; then
    info "Added for this machine:$CHOSEN"
  elif [ "$DRY_RUN" -eq 1 ] && [ "$pulled" = ' ' ]; then
    # A repository that is not enabled yet, such as multilib, keeps its answer until then.
    info "The real run may add the graphics driver or kernel headers that fit this machine."
  fi
}
native_add() {
  choose_packages "$@"
  for name in $CHOSEN; do set -- "$@" "$name"; done
  as_root pacman -S --needed --noconfirm "$@"
}
# Refreshing without upgrading is a partial upgrade, which Arch does not support.
native_refresh() {
  info "Arch does not support partial upgrades, so this also upgrades installed packages."
  as_root pacman -Syu --noconfirm
}

#: dnf
native_present() { rpm -q --whatprovides "$1" >/dev/null 2>&1; }
native_add() { as_root dnf install -y "$@"; }
# Some repositories sign their lists too, and dnf asks before it takes such a key.
native_refresh() { as_root dnf makecache -y; }

#: zypper
native_present() { rpm -q --whatprovides "$1" >/dev/null 2>&1; }
native_add() { as_root zypper --non-interactive install --auto-agree-with-licenses "$@"; }
native_refresh() { as_root zypper --non-interactive --gpg-auto-import-keys refresh; }

#: apk
native_present() { apk info -e "$1" >/dev/null 2>&1; }
native_add() { as_root apk add "$@"; }
native_refresh() {
  enable_community
  as_root apk update
}
# Fresh Alpine installs often have only the main repository enabled.
enable_community() {
  if grep -q '^[^#].*/community/*$' /etc/apk/repositories 2>/dev/null; then return 0; fi
  if ! grep -q '^[^#].*/main/*$' /etc/apk/repositories 2>/dev/null; then
    warn "There is no main repository in /etc/apk/repositories, so community was not added next to it."
    return 0
  fi
  as_root sed -i 's|^\([^#].*\)/main/*$|&\n\1/community|' /etc/apk/repositories
}

#: native
# Empty until the package lists are read. Then it has every package asked for, so a
# dry run does not list one twice.
REQUESTED=''
add_packages() {
  REQUESTED="$REQUESTED $* "
  native_add "$@"
}

refresh_packages() {
  REQUESTED="$REQUESTED "
  if [ "$SKIP_REFRESH" -eq 1 ]; then return 0; fi
  step "Refresh package lists"
  native_refresh || warn "Refreshing failed. Continuing with the package lists already on this machine."
}

# "@development-tools" and "pattern:devel_basis" name sets that no query reports as
# installed, so for them the word of the package manager has to do.
native_installed() {
  case $1 in
    @* | pattern:*) case "$names_accepted " in *" $1 "*) return 0 ;; esac ;;
  esac
  native_present "$1"
}

# Installs a list in one transaction. If that fails, retries one by one so a
# single bad package cannot take the others down with it.
#
# native_install <label in the report> <packages...>
native_install() {
  source_label=$1
  shift
  GROUPED=1
  names_present='' names_installed='' names_accepted=''
  remaining=$#
  while [ "$remaining" -gt 0 ]; do
    package=$1
    shift
    remaining=$((remaining - 1))
    if native_present "$package"; then
      record present "$source_label" "$package"
      names_present="$names_present $package"
    else
      set -- "$@" "$package"
    fi
  done
  if [ -n "$names_present" ]; then print_names "$DIM" "$SAME" "Already there:$names_present"; fi
  if [ $# -gt 0 ]; then
    if add_packages "$@"; then names_accepted=" $*"; elif [ $# -gt 1 ]; then
      warn "The group install failed. Retrying one package at a time."
      for package in "$@"; do
        if native_present "$package"; then continue; fi
        if native_add "$package"; then names_accepted="$names_accepted $package"; else warn "$package did not install."; fi
      done
    fi
    for package in "$@"; do
      if [ "$DRY_RUN" -eq 1 ]; then
        record planned "$source_label" "$package"
      elif native_installed "$package"; then
        record installed "$source_label" "$package"
        names_installed="$names_installed $package"
      else
        record failed "$source_label" "$package" "the package manager could not install it"
      fi
    done
    print_names "$GREEN" "$OK" "$names_installed"
  fi
  GROUPED=0
}

#: need-command
# need_command <command> <packages...>
# Installs helper packages for a command that is missing.
need_command() {
  if have "$1"; then return 0; fi
  if [ "$DRY_RUN" -eq 1 ]; then case $REQUESTED in *" $2 "*) return 0 ;; esac; fi
  # A setup without packages gets here with whatever lists the machine has.
  if [ -z "$REQUESTED" ]; then refresh_packages; fi
  needed_command=$1
  shift
  add_packages "$@" || return 1
  [ "$DRY_RUN" -eq 1 ] || have "$needed_command"
}

#: account
# Whose account changes: yours, also when you became root with sudo, doas or su.
setup_user() {
  if [ "$(id -u)" -ne 0 ]; then id -un; else printf '%s' "${SUDO_USER:-${DOAS_USER:-$(logname 2>/dev/null || printf 'root')}}"; fi
}

# check_account <packages|setup>
# Dotfiles, AUR builds and installers into ~/.local belong to whoever runs this.
check_account() {
  if [ "$1" = setup ] && [ "$PACKAGES_ONLY" -eq 1 ]; then return 0; fi
  if [ "$(id -u)" -ne 0 ] || [ "$(setup_user)" = root ]; then return 0; fi
  not_ready "Part of this setup belongs to $(setup_user), not to root. Run it without sudo: it asks for root access when it needs it."
}

#: work-dir
work_dir() {
  if [ -z "$WORK_DIR" ]; then
    WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/bootstack.XXXXXX") || die 3 "Could not create a temporary directory."
  fi
}

#: vendor
# Some packages rewrite their own repository entry once installed, so the
# package being there is the reliable sign that nothing is left to set up.
vendor_ready() {
  for package in $1; do
    if ! native_present "$package"; then return 1; fi
  done
  info "Its packages are already installed."
}

#: apt-repo
# apt_suite <uri>
# The release name to ask a vendor for. Some derivatives have a name of their own that
# no vendor knows, such as kali-rolling, and an entry with it breaks every apt update.
apt_suite() {
  # Only a dry run gets here without curl, and cannot ask.
  if ! have curl; then
    suite=$(os_codename)
    printf '%s' "${suite:-CODENAME}"
    return 0
  fi
  for suite in "$(os_codename)" "$TARGET_CODENAME"; do
    if [ -z "$suite" ]; then continue; fi
    curl -fsSL --retry 2 -o /dev/null "$1/dists/$suite/Release" 2>/dev/null
    suite_status=$?
    if [ "$suite_status" -eq 0 ]; then
      printf '%s' "$suite"
      return 0
    fi
    # Only an answer says that there is nothing. No connection says nothing at all.
    if [ "$suite_status" -ne 22 ]; then return 2; fi
  done
  return 1
}

# Whether apt reads this address. Entries that are commented out or switched off, as
# release upgrades leave them, do not count.
apt_repo_active() {
  for entry in /etc/apt/sources.list /etc/apt/sources.list.d/*.list /etc/apt/sources.list.d/*.sources; do
    if [ -r "$entry" ] && sed '/^[[:space:]]*#/d' "$entry" |
      awk -v RS= -v address="$1" 'index($0, address) && !/(^|\n)Enabled:[ \t]*[Nn]o/ { found = 1 } END { exit !found }'; then return 0; fi
  done
  return 1
}

# add_apt_repo <packages> <name> <file> <key url> <asc|gpg> <uri> <suite, or empty for the release> [components]
add_apt_repo() {
  step "Add the $2 repository"
  if vendor_ready "$1"; then return 0; fi
  shift
  # The package may manage its own entry; a second one with another key breaks apt.
  if apt_repo_active "${5%/}"; then
    info "Already configured."
    return 0
  fi
  repo_suite=$6
  if [ -z "$repo_suite" ]; then
    repo_suite=$(apt_suite "${5%/}")
    case $? in
      0) ;;
      1)
        record failed repository "$1" "it has nothing for this release ($(os_codename))"
        return 0
        ;;
      *)
        record failed repository "$1" "could not reach it"
        return 0
        ;;
    esac
  fi
  keyring=/etc/apt/keyrings/$2.$4
  if [ "$DRY_RUN" -eq 1 ]; then
    key_file=/tmp/bootstack.XXXXXX/key
  else
    work_dir
    key_file=$WORK_DIR/key
  fi
  if ! run curl -fsSL --retry 3 "$3" -o "$key_file"; then
    record failed repository "$1" "could not download its signing key"
    return 0
  fi
  as_root install -D -m 0644 "$key_file" "$keyring"
  architecture=$(dpkg --print-architecture 2>/dev/null || printf 'amd64')
  write_root_file "/etc/apt/sources.list.d/$2.list" \
    "deb [arch=$architecture signed-by=$keyring] $5 $repo_suite${7:+ $7}"
}

#: rpm-repo
# Whether dnf or zypper reads this address. Entries that are switched off do not count.
rpm_repo_active() {
  for entry in "$RPM_REPO_DIR"/*.repo; do
    if [ -r "$entry" ] && awk -v address="baseurl=$1" '
      /^\[/ { if (hit && on) found = 1; hit = 0; on = 1 }
      index($0, address) == 1 { hit = 1 }
      /^enabled[ \t]*=[ \t]*0/ { on = 0 }
      END { if (hit && on) found = 1; exit !found }' "$entry"; then return 0; fi
  done
  return 1
}

# add_rpm_repo <packages> <name> <file> <base url> <key url>
add_rpm_repo() {
  step "Add the $2 repository"
  if vendor_ready "$1"; then return 0; fi
  shift
  if rpm_repo_active "${3%/}"; then
    info "Already configured."
    return 0
  fi
  if ! as_root rpm --import "$4"; then
    record failed repository "$1" "could not import its signing key"
    return 0
  fi
  write_root_file "$RPM_REPO_DIR/$2.repo" "[$2]
name=$1
baseurl=$3
enabled=1
gpgcheck=1
gpgkey=$4"
}

#: epel
enable_epel() {
  step "Enable EPEL and CRB"
  if native_present epel-release && dnf repolist --enabled 2>/dev/null | grep -qi '^\(crb\|codeready\)'; then
    info "Already enabled."
    return 0
  fi
  if ! native_present epel-release; then
    # CentOS-like distros ship the package; RHEL needs the URL.
    as_root dnf install -y epel-release ||
      as_root dnf install -y "https://dl.fedoraproject.org/pub/epel/epel-release-latest-$(rpm -E '%rhel').noarch.rpm" ||
      record failed repository EPEL "could not install epel-release"
  fi
  as_root dnf install -y dnf-plugins-core || warn "dnf-plugins-core did not install."
  as_root /usr/bin/crb enable || warn "Could not enable CRB. Some EPEL packages may miss dependencies."
}

#: rpmfusion
enable_rpmfusion() {
  step "Enable RPM Fusion"
  if native_present rpmfusion-free-release && native_present rpmfusion-nonfree-release; then
    info "Already enabled."
    return 0
  fi
  if have rpm; then fedora_version=$(rpm -E '%fedora'); else fedora_version=VERSION; fi
  as_root dnf install -y \
    "https://mirrors.rpmfusion.org/free/fedora/rpmfusion-free-release-$fedora_version.noarch.rpm" \
    "https://mirrors.rpmfusion.org/nonfree/fedora/rpmfusion-nonfree-release-$fedora_version.noarch.rpm" ||
    record failed repository "RPM Fusion" "could not install the release packages"
}

#: multilib
enable_multilib() {
  step "Enable the multilib repository"
  if have pacman-conf && pacman-conf --repo-list | grep -qx multilib; then
    info "Already enabled."
    return 0
  fi
  as_root cp /etc/pacman.conf /etc/pacman.conf.bootstack-backup
  as_root sed -i '/^#\[multilib\]$/,/^#Include/ s/^#//' /etc/pacman.conf
  if [ "$DRY_RUN" -eq 0 ] && ! pacman-conf --repo-list | grep -qx multilib; then
    record failed repository multilib "no commented [multilib] section in /etc/pacman.conf"
  fi
}

#: flatpak
FLATPAK_READY=0
setup_flatpak() {
  step "Set up Flatpak and Flathub"
  if ! have flatpak; then info "Log out and back in afterwards, so your app menu picks up Flatpak apps."; fi
  if ! need_command flatpak flatpak; then
    record failed prerequisite flatpak "could not install it"
    return 0
  fi
  if ! as_root flatpak remote-add --system --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo; then
    record failed prerequisite Flathub "could not add the remote"
    return 0
  fi
  # Fedora ships the remote disabled.
  as_root flatpak remote-modify --system --enable flathub || warn "Could not enable the Flathub remote."
  FLATPAK_READY=1
}

flatpak_install() {
  for package in "$@"; do
    if have flatpak && flatpak info "$package" >/dev/null 2>&1; then
      record present flatpak "$package"
    elif [ "$FLATPAK_READY" -eq 0 ]; then
      record failed flatpak "$package" "Flatpak is not set up"
    elif as_root flatpak install --system --noninteractive -y flathub "$package"; then
      if [ "$DRY_RUN" -eq 1 ]; then record planned flatpak "$package"; else record installed flatpak "$package"; fi
    else
      record failed flatpak "$package" "flatpak could not install it"
    fi
  done
}

#: aur
AUR_HELPER=''
setup_aur_helper() {
  step "Set up an AUR helper"
  for helper in $AUR_PREFERENCE; do
    if have "$helper"; then
      AUR_HELPER=$helper
      info "Using $helper."
      return 0
    fi
  done
  if [ "$(id -u)" -eq 0 ]; then
    record failed prerequisite "AUR helper" "AUR packages cannot be built as root; run this as a regular user"
    return 0
  fi
  helper=${AUR_PREFERENCE%% *}
  info "Building $helper from https://aur.archlinux.org/$helper-bin.git"
  add_packages base-devel git || warn "The build tools did not install."
  if [ "$DRY_RUN" -eq 1 ]; then
    run git clone --depth 1 "https://aur.archlinux.org/$helper-bin.git"
    run makepkg -si --noconfirm
    AUR_HELPER=$helper
    return 0
  fi
  work_dir
  if run git clone --depth 1 "https://aur.archlinux.org/$helper-bin.git" "$WORK_DIR/$helper" &&
    (cd "$WORK_DIR/$helper" && run makepkg -si --noconfirm) && have "$helper"; then
    AUR_HELPER=$helper
  else
    record failed prerequisite "AUR helper" "could not build $helper"
  fi
}

# Without --yes the helper asks its own questions, so you can review PKGBUILDs.
aur_add() {
  if [ "$ASSUME_YES" -eq 1 ]; then
    run "$AUR_HELPER" -S --needed --noconfirm "$1"
  else
    run_attached "$AUR_HELPER" -S --needed "$1"
  fi
}

aur_install() {
  for package in "$@"; do
    if native_present "$package"; then
      record present aur "$package"
    elif [ -z "$AUR_HELPER" ]; then
      record failed aur "$package" "no AUR helper"
    elif aur_add "$package"; then
      if [ "$DRY_RUN" -eq 1 ]; then record planned aur "$package"; else record installed aur "$package"; fi
    else
      record failed aur "$package" "$AUR_HELPER could not build it"
    fi
  done
}

#: snap
SNAP_READY=0
setup_snapd() {
  step "Set up snapd"
  if [ "$SNAPD_SOURCE" = native ]; then
    need_command snap snapd || warn "snapd did not install."
  elif ! have snap; then
    aur_install snapd
  fi
  if [ "$DRY_RUN" -eq 0 ]; then
    if ! have snap; then
      record failed prerequisite snapd "could not install it"
      return 0
    fi
    if [ ! -d /run/systemd/system ]; then
      record failed prerequisite snapd "snaps need a system booted with systemd"
      return 0
    fi
  fi
  as_root systemctl enable --now snapd.socket || warn "Could not start snapd.socket."
  # Classic snaps expect /snap, which only the packages of Debian and Ubuntu create.
  case $TARGET in
    debian | ubuntu) ;;
    *) if [ ! -e /snap ]; then as_root ln -s /var/lib/snapd/snap /snap; fi ;;
  esac
  as_root snap wait system seed.loaded || warn "snapd is still starting."
  SNAP_READY=1
}

# snap_install <name> [--classic]
snap_install() {
  if have snap && snap list "$1" >/dev/null 2>&1; then
    record present snap "$1"
  elif [ "$SNAP_READY" -eq 0 ]; then
    record failed snap "$1" "snapd is not set up"
  elif as_root snap install "$@"; then
    if [ "$DRY_RUN" -eq 1 ]; then record planned snap "$1"; else record installed snap "$1"; fi
  else
    record failed snap "$1" "snap could not install it"
  fi
}

#: script
# script_install <name> <url> <sh|bash> <path it creates> <needed commands> [arguments]
script_install() {
  script_name=$1 script_url=$2 script_shell=$3 script_creates=$4 script_needs=$5
  shift 5
  if [ -e "$script_creates" ]; then
    record present script "$script_name"
    return 0
  fi
  for needed in $script_needs; do
    case $needed in
      awk) needed_package=gawk ;;
      *) needed_package=$needed ;;
    esac
    if ! need_command "$needed" "$needed_package"; then
      record failed script "$script_name" "needs the $needed command"
      return 0
    fi
  done
  info "$script_name comes from $script_url"
  if [ "$DRY_RUN" -eq 1 ]; then
    run curl -fsSL --retry 3 "$script_url" -o "$script_name.sh"
    run "$script_shell" "$script_name.sh" "$@"
    record planned script "$script_name"
    return 0
  fi
  work_dir
  if ! run curl -fsSL --retry 3 "$script_url" -o "$WORK_DIR/$script_name.sh"; then
    record failed script "$script_name" "could not download the installer"
    return 0
  fi
  mkdir -p "$HOME/.local/bin"
  run "$script_shell" "$WORK_DIR/$script_name.sh" "$@" </dev/null || warn "The $script_name installer reported an error."
  if [ -e "$script_creates" ]; then
    record installed script "$script_name"
  else
    record failed script "$script_name" "the installer did not create $script_creates"
  fi
}

#: group
# join_group <group>
join_group() {
  step "Add you to the $1 group"
  group_user=$(setup_user)
  if id -nG "$group_user" 2>/dev/null | tr ' ' '\n' | grep -qxF "$1"; then
    record present setup "$1 group"
  elif [ "$DRY_RUN" -eq 0 ] && ! grep -q "^$1:" /etc/group; then
    record failed setup "$1 group" "this machine has no such group"
  elif need_command usermod shadow && as_root usermod -aG "$1" "$group_user"; then
    if [ "$DRY_RUN" -eq 1 ]; then record planned setup "$1 group"; else record installed setup "$1 group"; fi
    info "Log out and back in for the group to take effect."
  else
    record failed setup "$1 group" "could not add $group_user to it"
  fi
}

#: systemd
# enable_service <unit> <system|user>
enable_service() {
  step "Start $1 now and at boot"
  if ! have systemctl; then
    if [ "$DRY_RUN" -eq 0 ]; then
      record failed setup "$1 service" "this system does not use systemd"
      return 0
    fi
  elif [ "$2" = user ]; then
    if systemctl --user is-enabled --quiet "$1" 2>/dev/null && systemctl --user is-active --quiet "$1" 2>/dev/null; then
      record present setup "$1 service"
      return 0
    fi
  elif systemctl is-enabled --quiet "$1" 2>/dev/null && { [ ! -d /run/systemd/system ] || systemctl is-active --quiet "$1"; }; then
    record present setup "$1 service"
    return 0
  fi
  if [ "$2" = user ]; then
    set -- "$1" run systemctl --user enable --now "$1"
  elif [ "$DRY_RUN" -eq 0 ] && [ ! -d /run/systemd/system ]; then
    # In a chroot or a container it can only start on the next boot.
    set -- "$1" as_root systemctl enable "$1"
  else
    set -- "$1" as_root systemctl enable --now "$1"
  fi
  service_unit=$1
  shift
  if "$@"; then
    if [ "$DRY_RUN" -eq 1 ]; then record planned setup "$service_unit service"; else record installed setup "$service_unit service"; fi
  else
    record failed setup "$service_unit service" "systemd could not start it"
  fi
}

#: openrc
# In a chroot or a container nothing is running, and services wait for the next boot.
openrc_running() { [ -e /run/openrc/softlevel ]; }

# enable_service <service> system
enable_service() {
  step "Start $1 now and at boot"
  if have rc-update && rc-update show default 2>/dev/null | grep -q "^ *$1 |" &&
    { ! openrc_running || rc-service "$1" status >/dev/null 2>&1; }; then
    record present setup "$1 service"
  elif [ "$DRY_RUN" -eq 0 ] && ! have rc-update; then
    record failed setup "$1 service" "this system does not use OpenRC"
  elif ! as_root rc-update add "$1" default; then
    record failed setup "$1 service" "OpenRC could not add it"
  elif [ "$DRY_RUN" -eq 0 ] && ! openrc_running; then
    record installed setup "$1 service"
  elif as_root rc-service "$1" start; then
    if [ "$DRY_RUN" -eq 1 ]; then record planned setup "$1 service"; else record installed setup "$1 service"; fi
  else
    record failed setup "$1 service" "it was added, but did not start"
  fi
}

#: service-init
# init_service <service> <path that shows it is done> <command...>
init_service() {
  if [ -e "$2" ]; then return 0; fi
  if [ "$DRY_RUN" -eq 0 ] && [ -n "$SUDO" ] && "$SUDO" test -e "$2"; then return 0; fi
  step "Prepare $1 for its first start"
  shift 2
  as_root "$@" || warn "The first-time setup reported an error."
}

#: shell
# login_shell <name> <where this distro installs it>
login_shell() {
  step "Make $1 your login shell"
  shell_user=$(setup_user)
  # Looking it up in PATH may give /usr/sbin/zsh, which is not in /etc/shells.
  shell_path=$2
  if [ ! -x "$shell_path" ]; then shell_path=$(command -v "$1") || shell_path=''; fi
  shell_now=$(awk -F : -v user="$shell_user" '$1 == user { print $7 }' /etc/passwd)
  if [ -n "$shell_path" ] && [ "${shell_now##*/}" = "$1" ]; then
    record present setup "$1 as login shell"
    return 0
  fi
  if [ -z "$shell_path" ]; then
    if [ "$DRY_RUN" -eq 0 ]; then
      record failed setup "$1 as login shell" "$1 is not installed"
      return 0
    fi
    shell_path=$2
  elif ! grep -qxF "$shell_path" /etc/shells 2>/dev/null; then
    write_root_file /etc/shells "$(cat /etc/shells 2>/dev/null)
$shell_path"
  fi
  if need_command usermod shadow && as_root usermod -s "$shell_path" "$shell_user"; then
    if [ "$DRY_RUN" -eq 1 ]; then record planned setup "$1 as login shell"; else record installed setup "$1 as login shell"; fi
    info "It applies from your next login."
  else
    record failed setup "$1 as login shell" "could not change it for $shell_user"
  fi
}

#: dotfiles
# Git may ask for a name, a password or whether to trust a host. Those questions get
# the terminal, and with --yes, where nobody is there to answer, they fail right away.
run_git() {
  if [ "$ASSUME_YES" -eq 0 ]; then
    run_attached "$@"
    return
  fi
  GIT_TERMINAL_PROMPT=0
  GIT_SSH_COMMAND=${GIT_SSH_COMMAND:-ssh -o BatchMode=yes}
  # Desktops set these to a program that opens a window and waits.
  GIT_ASKPASS=false SSH_ASKPASS=false SSH_ASKPASS_REQUIRE=never
  export GIT_TERMINAL_PROMPT GIT_SSH_COMMAND GIT_ASKPASS SSH_ASKPASS SSH_ASKPASS_REQUIRE
  run "$@"
}

# change_branch <branch> <folder> [--bare]
# A bare copy has no files of its own: its checkout comes later.
change_branch() {
  if [ -n "$3" ]; then
    run_git git -C "$2" fetch origin "$1:$1"
  else
    run_git git -C "$2" fetch origin && run git -C "$2" checkout "$1"
  fi
}

# fetch_dotfiles <repository> <branch, may be empty> <folder> [--bare]
# Returns 1 after recording why it failed.
fetch_dotfiles() {
  if ! need_command git git; then
    record failed setup dotfiles "git is not installed"
    return 1
  fi
  if [ -e "$3" ] && have git; then
    # Not "remote get-url", which applies insteadOf rules and returns another address.
    if [ "$(git -C "$3" config --get remote.origin.url 2>/dev/null)" != "$1" ]; then
      record failed setup dotfiles "$3 already exists and is not a copy of this repository"
      return 1
    fi
    DOTFILES_NEW=0
    current_branch=$(git -C "$3" symbolic-ref --short HEAD 2>/dev/null)
    if [ -n "$2" ] && [ "$current_branch" != "$2" ]; then
      DOTFILES_NEW=1
      if ! change_branch "$2" "$3" "${4:-}"; then
        record failed setup dotfiles "$3 is on the branch ${current_branch:-of another commit} and could not change to $2; commit your own changes there first"
        return 1
      fi
    fi
    if [ -z "${4:-}" ]; then
      run_git git -C "$3" pull --ff-only || warn "Could not update $3. Using it as it is."
    fi
    return 0
  fi
  DOTFILES_NEW=1
  if ! run_git git clone ${4:+"$4"} ${2:+--branch "$2"} "$1" "$3"; then
    record failed setup dotfiles "could not clone $1"
    return 1
  fi
}
finish_dotfiles() {
  if [ "$DOTFILES_NEW" -eq 0 ]; then
    record present setup dotfiles
  elif [ "$DRY_RUN" -eq 1 ]; then
    record planned setup dotfiles
  else
    record installed setup dotfiles
  fi
}

#: dotfiles-clone
# dotfiles_clone <repository> <branch> <folder>
dotfiles_clone() {
  step "Get your dotfiles"
  if fetch_dotfiles "$1" "$2" "$3"; then finish_dotfiles; fi
}

#: dotfiles-stow
# dotfiles_stow <repository> <branch> <folder> [folders to link...]
# stow never replaces a file it did not create: it stops and names it instead.
dotfiles_stow() {
  step "Link your dotfiles with stow"
  fetch_dotfiles "$1" "$2" "$3" || return 0
  if ! need_command stow stow; then
    record failed setup dotfiles "stow is not installed"
    return 0
  fi
  stow_from=$3
  shift 3
  if [ $# -eq 0 ]; then
    if [ "$DRY_RUN" -eq 1 ] && [ ! -d "$stow_from" ]; then
      set -- 'every folder in the repository'
    else
      for stow_folder in "$stow_from"/[!-]*/; do
        if [ ! -d "$stow_folder" ]; then continue; fi
        stow_folder=${stow_folder%/}
        set -- "$@" "${stow_folder##*/}"
      done
    fi
  fi
  if [ $# -eq 0 ]; then
    record failed setup dotfiles "the repository has no folders to link"
  elif run stow --dir "$stow_from" --target "$HOME" --restow "$@"; then
    finish_dotfiles
  else
    record failed setup dotfiles "stow could not link them; if files are in the way, move them and run this again"
  fi
}

#: dotfiles-bare
# dotfiles_bare <repository> <branch> <folder>
# Git refuses to overwrite files that are already in the home directory.
dotfiles_bare() {
  step "Check your dotfiles out over your home"
  fetch_dotfiles "$1" "$2" "$3" --bare || return 0
  # Set right after the checkout, so a copy without it was never checked out.
  if [ "$DOTFILES_NEW" -eq 0 ]; then
    if [ "$(git --git-dir="$3" config status.showUntrackedFiles)" = no ]; then
      finish_dotfiles
      return 0
    fi
    DOTFILES_NEW=1
  fi
  if run git --git-dir="$3" --work-tree="$HOME" checkout ${2:+"$2"}; then
    run git --git-dir="$3" config status.showUntrackedFiles no || warn "Could not configure the repository."
    finish_dotfiles
  else
    record failed setup dotfiles "if files in your home are in the way, move them and run this again"
  fi
}

#: dotfiles-chezmoi
# The owner and name at the end of a repository address, however it is written.
repository_name() { printf '%s\n' "$1" | sed 's|/*$||; s|\.git$||; s|.*[:/]\([^:/]*[:/][^:/]*\)$|\1|; y|:|/|'; }

chezmoi_applied() { chezmoi verify --exclude=scripts </dev/null >/dev/null 2>&1; }

# dotfiles_chezmoi <repository> <branch>
dotfiles_chezmoi() {
  step "Apply your dotfiles with chezmoi"
  if [ "$DRY_RUN" -eq 0 ] && ! have chezmoi; then
    record failed setup dotfiles "chezmoi is not installed"
    return 0
  fi
  DOTFILES_NEW=1
  chezmoi_source=''
  if have chezmoi; then chezmoi_source=$(chezmoi source-path 2>/dev/null); fi
  if [ -n "$chezmoi_source" ] && have git && chezmoi_origin=$(git -C "$chezmoi_source" config --get remote.origin.url 2>/dev/null); then
    if [ "$(repository_name "$chezmoi_origin")" != "$(repository_name "$1")" ]; then
      record failed setup dotfiles "chezmoi already manages another repository, $chezmoi_origin"
      return 0
    fi
    # There, but maybe never applied, when nobody answered its questions.
    if chezmoi_applied; then DOTFILES_NEW=0; fi
    current_branch=$(git -C "$chezmoi_source" symbolic-ref --short HEAD 2>/dev/null)
    if [ -n "$2" ] && [ "$current_branch" != "$2" ]; then
      DOTFILES_NEW=1
      if ! change_branch "$2" "$chezmoi_source" ''; then
        record failed setup dotfiles "chezmoi is on the branch ${current_branch:-of another commit} and could not change to $2; commit your own changes there first"
        return 0
      fi
    fi
    # With --init it asks again for what was never answered.
    set -- update --init
  else
    set -- init --apply ${2:+--branch "$2"} "$1"
  fi
  # Templates may ask for a name or an email address, on the terminal unless told not to.
  if [ "$ASSUME_YES" -eq 1 ]; then set -- --no-tty "$@"; fi
  if ! run_git chezmoi "$@"; then
    record failed setup dotfiles "chezmoi could not apply them"
  elif [ "$DRY_RUN" -eq 0 ] && ! chezmoi_applied; then
    # Cancelling one of its questions ends chezmoi as if all went well.
    record failed setup dotfiles "chezmoi ended, but some files differ from the repository; see which with: chezmoi status"
  else
    finish_dotfiles
  fi
}

#: command
# Reads a step from standard input, exactly as it is in the setup:
#   name:   what it does, if it has a name
#   run:    the command
#   unless: another command that succeeds when there is nothing left to do
read_step() {
  own_name='' own_run='' own_unless=''
  while IFS= read -r own_line; do
    case $own_line in
      'name:   '*) own_name=${own_line#????????} ;;
      'run:    '*) own_run=${own_line#????????} ;;
      'unless: '*) own_unless=${own_line#????????} ;;
    esac
  done
}

# own_command <user|root>, after read_step
own_command() {
  own_name=${own_name:-$own_run}
  step "$own_name"
  if [ -n "$own_unless" ]; then
    if [ "$DRY_RUN" -eq 1 ]; then
      info "Skipped when this succeeds: $own_unless"
    elif own_check "$1"; then
      record present setup "$own_name"
      return 0
    fi
  fi
  if [ "$1" = root ]; then set -- as_root; else set -- run; fi
  if "$@" sh -c "$own_run"; then
    if [ "$DRY_RUN" -eq 1 ]; then record planned setup "$own_name"; else record installed setup "$own_name"; fi
  else
    record failed setup "$own_name" "the command failed"
  fi
}
# With the same rights as the command, or it could not look at the same files.
own_check() {
  if [ "$1" = root ] && [ -n "$SUDO" ]; then
    "$SUDO" sh -c "$own_unless" </dev/null >/dev/null 2>&1
  else
    sh -c "$own_unless" </dev/null >/dev/null 2>&1
  fi
}

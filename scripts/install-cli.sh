#!/usr/bin/env bash
# Install, inspect (--check) or uninstall the standalone LifeLog CLI
# (`lifelog` + its native sidecar `lifelog-host`) for the current user on
# macOS (arm64/x64) and Linux (x64).
#
# Shares the default workspace (~/.local/share/timeflow, or TIMEFLOW_DIR) and
# OS-keychain credentials with the desktop app. Only owned files are replaced
# or removed (tracked by an install manifest), desktop-app-managed links are
# never replaced without --overwrite, and PATH additions are written as an
# idempotent, exactly removable marked block. Workspace data and keychain
# entries are never modified.
#
# Usage:
#   install-cli.sh [--from DIR | --tag vX.Y.Z] [--dir DIR] [--node]
#                  [--no-path] [--overwrite] [--allow-unverified] [--check]
#   install-cli.sh --uninstall [--dir DIR]
#
# Release builds ship this script as `lifelog-cli-install.sh`. Without --from
# it downloads from GitHub Releases (default: latest) and verifies each
# published .sha256 (fail closed).
set -euo pipefail
REPO="${LIFELOG_RELEASE_REPO:-King-ty/LifeLog}"
BEGIN='# >>> lifelog-cli >>>'
END='# <<< lifelog-cli <<<'

FROM=''
TAG=''
DIR=''
WITH_NODE=0
NO_PATH=0
OVERWRITE=0
ALLOW_UNVERIFIED=0
CHECK=0
UNINSTALL=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --from) [ -n "${2:-}" ] || { echo "--from needs a value" >&2; exit 2; }; FROM="$2"; shift 2 ;;
    --tag) [ -n "${2:-}" ] || { echo "--tag needs a value" >&2; exit 2; }; TAG="$2"; shift 2 ;;
    --dir) [ -n "${2:-}" ] || { echo "--dir needs a value" >&2; exit 2; }; DIR="$2"; shift 2 ;;
    --node) WITH_NODE=1; shift ;;
    --no-path) NO_PATH=1; shift ;;
    --overwrite) OVERWRITE=1; shift ;;
    --allow-unverified) ALLOW_UNVERIFIED=1; shift ;;
    --check | --dry-run) CHECK=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h | --help) sed -n '1,21p' "$0"; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done
if [ -z "${HOME:-}" ] || [ "${HOME#/}" = "$HOME" ]; then
  echo "HOME must be an absolute path" >&2
  exit 2
fi
DIR="${DIR/#\~/$HOME}"
DIR="${DIR:-$HOME/.local/bin}"
case "$DIR" in
  /*) ;;
  *) echo "--dir must be an absolute path: $DIR" >&2; exit 2 ;;
esac
# Trim a single trailing slash for canonical comparisons.
[ "$DIR" != / ] && DIR="${DIR%/}"
[ "$DIR" != / ] || { echo "Refusing to install into /" >&2; exit 2; }
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/lifelog"
STATE="$STATE_DIR/cli-install.json"

# Internal override for deterministic unit tests (profile planning only).
OS_NAME="${LIFELOG_INSTALL_OS:-$(uname -s)}"
ARCH_NAME="${LIFELOG_INSTALL_ARCH:-$(uname -m)}"
SHELL_NAME="$(basename "${SHELL:-}")"

say() { printf '%s\n' "$*"; }
sha256_of() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    echo "Need shasum or sha256sum on PATH" >&2
    exit 2
  fi
}
detect_target() {
  case "$OS_NAME:$ARCH_NAME" in
    Darwin:arm64 | Darwin:aarch64) printf 'macos-arm64' ;;
    Darwin:x86_64) printf 'macos-x64' ;;
    Linux:x86_64 | Linux:amd64) printf 'linux-x64' ;;
    *) echo "Unsupported platform/architecture: $OS_NAME $ARCH_NAME (use Windows installer script on Windows)" >&2; exit 2 ;;
  esac
}
json_escape() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
json_unescape() { sed 's/\\"/"/g; s/\\\\/\\/g'; }
shq() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
write_atomic() { # dest (content on stdin)
  local tmp="$1.lifelog-$$.tmp"
  cat > "$tmp" && mv -f "$tmp" "$1"
}
# Remove our marked block using the same separator invariant as the GUI app.
strip_block() {
  awk -v b="$BEGIN" -v e="$END" '
    { raw[NR]=$0 }
    END {
      # Identify complete marked blocks.
      in_block=0; keep_n=0
      for (i = 1; i <= NR; i++) {
        line = raw[i]
        if (!in_block && line == b) {
          in_block=1
          if (keep_n > 0 && keep[keep_n] == "") { keep_n--; dropped=1 } else dropped=0
          start_kept=keep_n
          continue
        }
        if (in_block) {
          if (line == e) { in_block=0; block_end=i }
          continue
        }
        keep[++keep_n] = line
      }
      for (i = 1; i <= keep_n; i++) {
        # When we dropped no blank separator AND the block was the very last
        # content in the file, restore the original missing trailing newline.
        no_nl = (dropped == 0 && block_end == NR && i == keep_n && i >= start_kept)
        if (no_nl) printf "%s", keep[i]; else printf "%s\n", keep[i]
      }
    }
  ' "$1"
}
has_block() {
  [ -f "$1" ] && grep -Fqx "$BEGIN" "$1" && grep -Fqx "$END" "$1"
}
managed_block() {
  if [ "$DIR" = "$HOME/.local/bin" ]; then
    cat <<BLK
$BEGIN
# Adds the LifeLog CLI (lifelog) to PATH; managed by install-cli.sh.
if [ -d "\$HOME/.local/bin" ]; then
  case ":\$PATH:" in
    *":\$HOME/.local/bin:"*) ;;
    *) export PATH="\$HOME/.local/bin:\$PATH" ;;
  esac
fi
$END
BLK
  else
    local q
    q="$(shq "$DIR")"
    cat <<BLK
$BEGIN
# Adds the LifeLog CLI (lifelog) to PATH; managed by install-cli.sh.
if [ -d $q ]; then
  case ":\$PATH:" in
    *:$q:*) ;;
    *) export PATH=$q:"\$PATH" ;;
  esac
fi
$END
BLK
  fi
}
# True when a profile already adds DIR (or $HOME-relative form) outside our block.
# Reads candidate files from HINT_FILES (line-based: safe for HOMEs with spaces).
user_configures_dir() {
  local f cleaned needle
  needle="$DIR"
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    [ -f "$f" ] && [ ! -L "$f" ] || continue
    cleaned="$(mktemp "${TMPDIR:-/tmp}/lifelog-prof.XXXXXX")"
    if has_block "$f"; then strip_block "$f" > "$cleaned"; else cp "$f" "$cleaned"; fi
    local code
    code="$(grep -v '^[[:space:]]*#' "$cleaned" || true)"
    rm -f "$cleaned"
    case "$code" in
      *"$needle"*) return 0 ;;
    esac
    local rel="${DIR#"$HOME"/}"
    case "$rel" in
      /*) continue ;;
      *) case "$code" in *"\$HOME/$rel"* | *'${HOME}/'"$rel"* | *"~/$rel"*) return 0 ;; esac ;;
    esac
  done <<HINTS
$(HINT_FILES)
HINTS
  return 1
}
target_profiles() {
  if [ "$OS_NAME" = Darwin ]; then
    if [ "$SHELL_NAME" = bash ]; then
      printf '.bash_profile\n'
      [ -f "$HOME/.zprofile" ] && printf '.zprofile\n'
    else
      printf '.zprofile\n'
      [ -f "$HOME/.bash_profile" ] && printf '.bash_profile\n'
    fi
  else
    [ "$SHELL_NAME" = zsh ] && printf '.zprofile\n'
    printf '.profile\n'
    [ -f "$HOME/.bashrc" ] && printf '.bashrc\n'
    true
  fi
  return 0
}
HINT_FILES() {
  printf '%s\n' "$HOME/.zprofile" "$HOME/.zshrc" "$HOME/.zshenv" \
    "$HOME/.bash_profile" "$HOME/.bashrc" "$HOME/.profile"
}
gui_owned_link_at() {
  [ -L "$1" ] || return 1
  case "$(readlink "$1")" in
    */LifeLog.app/Contents/Resources/cli/lifelog | */LifeLog.app/Contents/Resources/cli/lifelog-host) return 0 ;;
    *) return 1 ;;
  esac
}
manifest_file_sha() { # path -> sha from manifest (or empty)
  [ -f "$STATE" ] || return 0
  local target_esc p h
  target_esc="$(json_escape "$1")"
  awk -v key="$target_esc" '
    /"files": *\{/ { f=1; next }
    f && /\}/ { exit }
    f {
      line=$0; gsub(/^[[:space:]]+/, "", line)
      k="\"" key "\": \""
      if (index(line, k) == 1) { v=substr(line, length(k)+1); sub(/",?$/, "", v); print v; exit }
    }
  ' "$STATE"
}
manifest_entries() { # [state] -> emits <escaped-path>\t<sha256>
  local st="${1:-$STATE}"
  [ -f "$st" ] || return 0
  awk '
    /"files": *\{/ { f=1; next }
    f && /\}/ { exit }
    f {
      s=$0; sub(/^[[:space:]]*"/, "", s)
      q=index(s, "\":"); if (!q) next
      path=substr(s, 1, q-1)
      r=substr(s, q+2); sub(/^[[:space:]]*"/, "", r); sub(/",?[[:space:]]*$/, "", r)
      printf "%s\t%s\n", path, r
    }
  ' "$st"
}
manifest_dir() {
  [ -f "$STATE" ] || return 0
  sed -n 's/^  "dir": "\(.*\)",$/\1/p' "$STATE" | head -n1
}
manifest_profiles() {
  [ -f "$STATE" ] || return 0
  sed -n 's/^    "\(\.[A-Za-z0-9_.-]*\)".*$/\1/p' "$STATE"
}
workspace_note() {
  local ws="${TIMEFLOW_DIR:-$HOME/.local/share/timeflow}"
  if [ -f "$ws/manifest.json" ]; then
    say "Workspace: reusing existing workspace at $ws (storage and OS-keychain credentials shared; untouched)."
  else
    say "Workspace: none yet at $ws — run 'lifelog init' to create it (same default as the desktop app)."
  fi
  if [ "$OS_NAME" = Darwin ] && { [ -d /Applications/LifeLog.app ] || [ -d "$HOME/Applications/LifeLog.app" ]; }; then
    say "Desktop app detected on this Mac; both entry points share the default workspace and keychain."
  fi
}
remove_blocks_from_profiles() {
  local prof p tmp
  for prof in $( { manifest_profiles; printf '.zprofile\n.profile\n.bashrc\n.bash_profile\n'; } | awk '!seen[$0]++' ); do
    case "$prof" in /*) continue ;; esac
    p="$HOME/$prof"
    if [ -L "$p" ] && has_block "$p"; then
      say "Skipping symlinked profile ~/$prof (contains managed block; edit manually)."
      continue
    fi
    has_block "$p" || continue
    tmp="$p.lifelog-$$.tmp"
    strip_block "$p" > "$tmp" && mv -f "$tmp" "$p"
    say "Removed managed PATH block from ~/$prof"
  done
}
do_uninstall() {
  local removed=0 kept=0 mdir p h cur
  if [ -f "$STATE" ]; then
    mdir="$(manifest_dir)"
    if [ -n "$mdir" ] && [ "$mdir" != "$DIR" ]; then
      DIR="$mdir"
      say "Using install directory recorded in manifest: $DIR"
    fi
    UNINST_LIST="$(mktemp "${TMPDIR:-/tmp}/lifelog-uninst.XXXXXX")"
    manifest_entries > "$UNINST_LIST"
    while IFS="$(printf '\t')" read -r ep h; do
      p="$(printf '%s' "$ep" | json_unescape)"
      [ -n "$p" ] || continue
      if [ ! -e "$p" ] && [ ! -L "$p" ]; then continue; fi
      if [ ! -L "$p" ] && [ -f "$p" ]; then cur="$(sha256_of "$p")"; else cur=''; fi
      if [ -n "$cur" ] && [ "$cur" = "$h" ]; then
        rm -f "$p"
        removed=$((removed + 1))
        say "Removed $p"
      else
        kept=$((kept + 1))
        say "Kept $p (changed or replaced since install)"
      fi
    done < "$UNINST_LIST"
    rm -f "$UNINST_LIST"
    remove_blocks_from_profiles
    rm -f "$STATE"
  else
    say "No install manifest found; only managed PATH blocks are checked (files left in place)."
    remove_blocks_from_profiles
  fi
  rmdir "$STATE_DIR" 2>/dev/null || true
  say "Uninstall done (removed=$removed, kept=$kept). Workspace data and keychain credentials are untouched."
  workspace_note
}
if [ "$UNINSTALL" = 1 ]; then
  do_uninstall
  exit 0
fi

TARGET="$(detect_target)"
CLI_ASSET="lifelog-$TARGET"
HOST_ASSET="lifelog-host-$TARGET"
NODE_ASSET='lifelog-cli-node.mjs'
if [ -n "$FROM" ] && [ ! -d "${FROM/#\~/$HOME}" ]; then
  echo "--from directory not found: $FROM" >&2
  exit 2
fi
[ -n "$FROM" ] && FROM="${FROM/#\~/$HOME}"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/lifelog-cli-stage.XXXXXX")"
cleanup() { rm -rf "$STAGE"; }
trap cleanup EXIT
resolve_latest_tag() {
  if command -v gh >/dev/null 2>&1; then
    gh api "repos/$REPO/releases/latest" --jq .tag_name 2>/dev/null && return 0
  fi
  curl -fsSLI -o /dev/null -w '%{url_effective}\n' "https://github.com/$REPO/releases/latest" | sed 's#.*/tag/##'
}
fetch() {
  local a="$1"
  if [ -n "$FROM" ]; then
    [ -f "$FROM/$a" ] && cp "$FROM/$a" "$STAGE/$a"
    return
  fi
  curl -fsSL "https://github.com/$REPO/releases/download/$TAG/$a" -o "$STAGE/$a" 2>/dev/null
}
if [ -z "$FROM" ] && [ -z "$TAG" ]; then TAG="$(resolve_latest_tag)"; fi
if [ -z "$FROM" ] && [ -z "$TAG" ]; then
  echo "Could not resolve a release tag; pass --tag vX.Y.Z or --from DIR" >&2
  exit 1
fi
ASSETS="$CLI_ASSET $HOST_ASSET"
[ "$WITH_NODE" = 1 ] && ASSETS="$ASSETS $NODE_ASSET"
for a in $ASSETS; do
  fetch "$a" || { echo "Missing asset: $a (${FROM:-release $TAG})" >&2; exit 1; }
  if fetch "$a.sha256"; then
    expected="$(awk 'NR==1{print $1}' "$STAGE/$a.sha256")"
    actual="$(sha256_of "$STAGE/$a")"
    if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then
      echo "SHA-256 mismatch for $a; refusing to install" >&2
      exit 1
    fi
  elif [ "$ALLOW_UNVERIFIED" != 1 ]; then
    echo "No published checksum ($a.sha256) found; pass --allow-unverified only for local unhashed builds" >&2
    exit 1
  else
    say "WARNING: installing $a without a published checksum (--allow-unverified)"
  fi
done
if [ -L "$DIR" ] || { [ -e "$DIR" ] && [ ! -d "$DIR" ]; }; then
  echo "Install path must be a real directory (not a symlink/file): $DIR" >&2
  exit 1
fi
DEST_CLI="$DIR/lifelog"
DEST_HOST="$DIR/lifelog-host"
DEST_NODE="$DIR/$NODE_ASSET"
check_slot() { # dest src
  local d="$1" s="$2" cur old
  if [ -L "$d" ]; then
    if [ "$OVERWRITE" != 1 ]; then
      if gui_owned_link_at "$d"; then
        echo "Refusing to replace desktop-app-managed link $d (remove it in app Settings first, or pass --overwrite)" >&2
      else
        echo "Refusing to replace symlink $d (pass --overwrite to override)" >&2
      fi
      exit 1
    fi
    return 0
  fi
  [ -e "$d" ] || return 0
  [ -f "$d" ] || { echo "Destination exists and is not a file: $d" >&2; exit 1; }
  cur="$(sha256_of "$d")"
  [ "$cur" = "$(sha256_of "$s")" ] && return 0
  [ "$OVERWRITE" = 1 ] && return 0
  old="$(manifest_file_sha "$d")"
  if [ -n "$old" ] && [ "$old" = "$cur" ]; then return 0; fi
  echo "Refusing to overwrite $d (not installed by this script or modified; pass --overwrite to replace)" >&2
  exit 1
}
check_slot "$DEST_CLI" "$STAGE/$CLI_ASSET"
check_slot "$DEST_HOST" "$STAGE/$HOST_ASSET"
[ "$WITH_NODE" = 1 ] && check_slot "$DEST_NODE" "$STAGE/$NODE_ASSET"

# Plan profile edits (newline-separated profile names) before writing anything.
PATH_PLAN=''
if [ "$NO_PATH" != 1 ]; then
  # shellcheck disable=SC2046
  PROFILES_TO_CHECK="$(target_profiles)"
  while IFS= read -r prof; do
    [ -n "$prof" ] || continue
    p="$HOME/$prof"
    if [ -L "$p" ]; then
      say "Skipping symlinked profile ~/$prof (edit it manually)."
      continue
    fi
    if has_block "$p"; then
      # Refresh block if install directory moved (custom dir) and differs.
      if [ "$DIR" = "$HOME/.local/bin" ] || grep -Fq "if [ -d $(shq "$DIR") ]" "$p"; then
        continue
      fi
    fi
    # User's own PATH config outside our blocks takes precedence (add once).
    if ! has_block "$p" && user_configures_dir; then
      continue
    fi
    PATH_PLAN="$PATH_PLAN$prof
"
  done <<LIST
$PROFILES_TO_CHECK
LIST
fi
case ":$PATH:" in *":$DIR:"*) ON_PATH=yes ;; *) ON_PATH=no ;; esac
say "Target: $TARGET (source: ${FROM:-release $TAG})"
say "Install dir: $DIR (on current PATH: $ON_PATH)"
if [ -n "$PATH_PLAN" ]; then
  PLAN_NAMES="$(printf '%s\n' "$PATH_PLAN" | sed '/^$/d; s/^/~\//' | awk 'NR>1{printf ", "}{printf "%s", $0}')"
  say "Profiles to update: ${PLAN_NAMES:- none}"
else
  say "Profiles to update: none"
fi
workspace_note
if [ "$CHECK" = 1 ]; then
  say "Dry run (--check): nothing was written."
  exit 0
fi
mkdir -p "$DIR"
install_one() { # src dest mode
  local tmp="$2.lifelog-$$.tmp"
  cp "$1" "$tmp"
  chmod "$3" "$tmp"
  rm -f "$2"
  mv -f "$tmp" "$2"
}
install_one "$STAGE/$CLI_ASSET" "$DEST_CLI" 755
install_one "$STAGE/$HOST_ASSET" "$DEST_HOST" 755
say "Installed $DEST_CLI and $DEST_HOST"
if [ "$WITH_NODE" = 1 ]; then
  install_one "$STAGE/$NODE_ASSET" "$DEST_NODE" 644
  say "Installed $DEST_NODE (run with Node.js 22.13+)"
fi
UPDATED_PROFILES=''
while IFS= read -r prof; do
  [ -n "$prof" ] || continue
  p="$HOME/$prof"
  if has_block "$p"; then
    tmp="$p.lifelog-$$.tmp"
    strip_block "$p" > "$tmp"
  else
    tmp="$p.lifelog-$$.tmp"
    if [ -f "$p" ] && [ -s "$p" ]; then
      cp "$p" "$tmp"
      # Follow the exact block invariant (matches GUI app).
      if [ -n "$(tail -c1 "$p")" ]; then
        printf '\n' >> "$tmp"
      elif [ "$(tail -n1 "$p")" != "" ]; then
        printf '\n' >> "$tmp"
      fi
    else
      : > "$tmp"
    fi
  fi
  managed_block >> "$tmp"
  mv -f "$tmp" "$p"
  say "Wrote managed PATH block to ~/$prof"
  UPDATED_PROFILES="$UPDATED_PROFILES$prof
"
done <<LIST
$PATH_PLAN
LIST
mkdir -p "$STATE_DIR"
{
  printf '{\n  "version": 1,\n  "dir": "%s",\n  "profiles": [\n' "$(json_escape "$DIR")"
  sep=''
  while IFS= read -r prof; do
    [ -n "$prof" ] || continue
    printf '%s    "%s"' "$sep" "$prof"
    sep=',\n'
  done <<LIST
$(printf '%s' "$UPDATED_PROFILES" | awk '!seen[$0]++' )
LIST
  printf '\n  ],\n  "files": {\n'
  first=1
  emit_file() {
    [ "$first" = 1 ] && first=0 || printf ',\n'
    printf '    "%s": "%s"' "$(json_escape "$1")" "$2"
  }
  for p in "$DEST_CLI" "$DEST_HOST" "$DEST_NODE"; do
    [ "$p" = "$DEST_NODE" ] && [ "$WITH_NODE" != 1 ] && continue
    emit_file "$p" "$(sha256_of "$p")"
  done
  # Preserve ownership of files installed in earlier runs (e.g. a prior --node
  # bundle) while they still match their recorded hash.
  if [ -f "$STATE" ]; then
    PREV_LIST="$(mktemp "${TMPDIR:-/tmp}/lifelog-prev.XXXXXX")"
    manifest_entries "$STATE" > "$PREV_LIST"
    while IFS="$(printf '\t')" read -r ep h; do
      op="$(printf '%s' "$ep" | json_unescape)"
      [ -n "$op" ] || continue
      case "$op" in
        "$DEST_CLI" | "$DEST_HOST") continue ;;
        "$DEST_NODE") [ "$WITH_NODE" = 1 ] && continue ;;
      esac
      if [ -f "$op" ] && [ ! -L "$op" ] && [ "$(sha256_of "$op")" = "$h" ]; then
        emit_file "$op" "$h"
      fi
    done < "$PREV_LIST"
    rm -f "$PREV_LIST"
  fi
  printf '\n  }\n}\n'
} | write_atomic "$STATE"
say "Manifest: $STATE"
if "$DEST_CLI" --version >/dev/null 2>&1 || "$DEST_CLI" help >/dev/null 2>&1; then
  say "Verified: lifelog runs."
else
  say "Note: could not verify running lifelog here (check CPU/OS support or open a new terminal)."
fi
say "Open a new terminal (or re-source your profile) and run: lifelog help"

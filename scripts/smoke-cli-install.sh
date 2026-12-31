#!/usr/bin/env bash
# Real-binary smoke for scripts/install-cli.sh using locally built release
# assets. Runs entirely inside an isolated temp HOME/workspace (never touches
# the caller's dotfiles, workspace or keychain).
# Usage: smoke-cli-install.sh <assets-dir> <macos-arm64|macos-x64|linux-x64>
set -euo pipefail
ASSETS="${1:?assets dir}"
TARGET="${2:?target}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
QA="$(mktemp -d "${TMPDIR:-/tmp}/lifelog-install-smoke.XXXXXX")"
trap 'rm -rf "$QA"' EXIT
mkdir -p "$QA/homedir"
case "$TARGET" in
  macos-*) OS_NAME=Darwin; ARCH_NAME=$([ "$TARGET" = macos-x64 ] && echo x86_64 || echo arm64); SHELL_NAME=/bin/zsh ;;
  linux-*) OS_NAME=Linux; ARCH_NAME=x86_64; SHELL_NAME=/bin/bash ;;
  *) echo "Unsupported target $TARGET" >&2; exit 2 ;;
esac
run_installer() {
  env HOME="$QA/homedir" SHELL="$SHELL_NAME" LIFELOG_INSTALL_OS="$OS_NAME" \
    LIFELOG_INSTALL_ARCH="$ARCH_NAME" LIFELOG_HOST_EPHEMERAL_VAULT=1 \
    bash "$ROOT/scripts/install-cli.sh" "$@"
}
WS="$QA/ws"
WITH_NODE=0; EXPECTED=2
if [ -f "$ASSETS/lifelog-cli-node.mjs" ]; then WITH_NODE=1; EXPECTED=3; fi
NODE_FLAG=(); [ "$WITH_NODE" = 1 ] && NODE_FLAG=(--node)
run_installer --from "$ASSETS" ${NODE_FLAG[@]+"${NODE_FLAG[@]}"} >"$QA/install.log"
grep -q 'Verified: lifelog runs.' "$QA/install.log" || { cat "$QA/install.log"; exit 1; }
BIN="$QA/homedir/.local/bin"
CLI="$BIN/lifelog"
"$CLI" init --path "$WS" --json >/dev/null
"$CLI" add --path "$WS" --from 2026-01-01T09:00:00Z --to 2026-01-01T10:00:00Z --text 'cli-install-smoke' --json >/dev/null
LIST="$("$CLI" list --path "$WS" --json)"
echo "$LIST" | grep -q 'cli-install-smoke'
# PATH block picks up the installed binary in a fresh shell (profiles applied).
if [ "$OS_NAME" = Darwin ] && command -v zsh >/dev/null 2>&1; then
  HOME="$QA/homedir" zsh -lic 'command -v lifelog && lifelog --path "'"$WS"'" list --json' | grep -q 'cli-install-smoke'
elif [ "$OS_NAME" = Linux ]; then
  HOME="$QA/homedir" PATH=/usr/bin:/bin LIFELOG_HOST_EPHEMERAL_VAULT=1 /bin/sh -c '. "$HOME/.profile" && command -v lifelog && lifelog --path "'"$WS"'" list --json' | grep -q 'cli-install-smoke'
fi
# Idempotent re-install keeps a single block; uninstall removes binaries/blocks and keeps workspace.
run_installer --from "$ASSETS" >/dev/null
for f in "$QA/homedir/.zprofile" "$QA/homedir/.profile"; do
  [ -f "$f" ] && [ "$(grep -c '>>> lifelog-cli' "$f")" -le 1 ]
done
UNINST="$(run_installer --uninstall)"
echo "$UNINST" | grep -q "removed=$EXPECTED"
[ ! -e "$CLI" ] && [ ! -e "$BIN/lifelog-host" ]
if [ "$WITH_NODE" = 1 ]; then [ ! -e "$BIN/lifelog-cli-node.mjs" ]; fi
[ -f "$WS/manifest.json" ]
[ "$(find "$WS" -name '*.json' -exec grep -l 'cli-install-smoke' {} + | wc -l)" -ge 1 ]
echo "CLI installer smoke passed ($TARGET): install, PATH, real-backend run, idempotence, uninstall."

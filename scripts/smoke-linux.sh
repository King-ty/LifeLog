#!/usr/bin/env bash
# Called by the Linux CI runner with a fresh HOME, D-Bus session and X server.
set -euo pipefail
test "$GITHUB_ACTIONS" = true
test "$RUNNER_OS" = Linux
test -d "$XDG_RUNTIME_DIR"
test ! -e "$XDG_DATA_HOME/keyrings"
printf '%s' 'fixture' | gnome-keyring-daemon --unlock --components=secrets >/dev/null
gnome-keyring-daemon --start --components=secrets >/dev/null
# A debug Tauri client can use the development origin. Serve only the desktop
# bundle built above, and fail if something else owns the port.
node_modules/.bin/vite preview --config vite.desktop.config.ts \
  --host 127.0.0.1 --port 1420 --strictPort &
preview=$!
trap 'kill "$preview" 2>/dev/null || true' EXIT
curl --fail --silent --retry 10 --retry-connrefused http://127.0.0.1:1420/ >/dev/null
kill -0 "$preview"
node scripts/smoke-desktop.mjs src-tauri/target/debug/timeflow-desktop \
  native/cli-host/target/debug/lifelog "$RUNNER_TEMP/desktop"
cat "$RUNNER_TEMP/desktop/desktop-persistence.json"

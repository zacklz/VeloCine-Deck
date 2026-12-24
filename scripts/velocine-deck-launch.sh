#!/usr/bin/env bash
set -euo pipefail

# Official SteamOS / Linux launcher wrapper for VeloCine Deck AppImage.
# Ensures DISPLAY, GDK_BACKEND, XDG_RUNTIME_DIR, and WebKitGTK flags are set
# even when launched from Steam Game Mode or minimal sessions.

export LC_NUMERIC=C
export DISPLAY="${DISPLAY:-:0}"
export GDK_BACKEND="${GDK_BACKEND:-x11}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
export WEBKIT_DISABLE_DMABUF_RENDERER="${WEBKIT_DISABLE_DMABUF_RENDERER:-0}"

APPIMAGE="${1:-}"
if [[ -z "$APPIMAGE" ]]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  APPIMAGE="$(find "$SCRIPT_DIR" "$HOME/Applications" "$HOME/Downloads" -maxdepth 2 -name 'VeloCine*Deck*.AppImage' 2>/dev/null | head -n1 || true)"
fi

if [[ -z "$APPIMAGE" || ! -f "$APPIMAGE" ]]; then
  echo "ERROR: Could not find VeloCine Deck AppImage. Pass path as first argument." >&2
  exit 1
fi

chmod +x "$APPIMAGE"
exec "$APPIMAGE"

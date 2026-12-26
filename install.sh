#!/usr/bin/env bash
# Tsunagu-Pad, pemasang untuk Ubuntu 24.04+ (GNOME).
# Bagian root (paket, hotspot, izin) ada di system/install-system.sh
# dan hanya meminta sudo sekali; sisanya dipasang ke ~/.local tanpa root.
set -euo pipefail
cd "$(dirname "$0")"

say()  { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m %s\n' "$*"; }

if [[ $EUID -eq 0 ]]; then
    echo "Run it without sudo: ./install.sh (it asks for sudo when needed)." >&2
    exit 1
fi

say "System components (needs sudo)"
sudo "$PWD/system/install-system.sh" "$USER"

say "Building Tsunagu-Pad"
make clean >/dev/null
make

say "Installing into ~/.local"
make install

say "Checking the video encoder"
"$HOME/.local/bin/tsunagupad" probe || warn "No H.264 encoder found, check the GStreamer packages."

say "Turning on the Tsunagu-Pad button in Quick Settings"
if ! gnome-extensions enable tsunagu-pad@local 2>/dev/null; then
    if [[ "${XDG_SESSION_TYPE:-}" == "x11" ]]; then
        warn "GNOME does not know the panel yet. Press Alt+F2, type r, then Enter. After that, run:"
    else
        warn "GNOME does not know the panel yet. Log out and log in again once. After that, run:"
    fi
    warn "gnome-extensions enable tsunagu-pad@local"
fi
if [[ "${XDG_SESSION_TYPE:-}" != "x11" ]]; then
    warn "The first time you share a screen on Wayland, GNOME may ask for permission: choose the screen and turn on \"Allow Remote Interaction\"."
fi

say "Done! Open Quick Settings (top right corner) and tap the Tsunagu-Pad button."

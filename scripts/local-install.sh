#!/usr/bin/env bash
# Local fork: build the Linux AppImage from the current checkout and install it for this user.
# Usage: scripts/local-install.sh
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
install_dir="$HOME/Applications"
app_path="$install_dir/T3-Code-Fork.AppImage"
icon_path="$HOME/.local/share/icons/hicolor/512x512/apps/t3code-fork.png"
desktop_path="$HOME/.local/share/applications/t3code-fork.desktop"

# shellcheck disable=SC1091
. "$HOME/.config/vite-plus/env"
# shellcheck disable=SC1091
[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"

cd "$repo_dir"
vp i
rm -f release/*.AppImage
T3CODE_GLIBC_CEILING="$(ldd --version | head -1 | grep -oE '[0-9]+\.[0-9]+$')" \
  T3CODE_SKIP_DEB=1 \
  vp run dist:desktop:linux

built="$(ls -t release/*.AppImage | head -1)"
mkdir -p "$install_dir" "$(dirname "$icon_path")" "$(dirname "$desktop_path")"
install -m 755 "$built" "$app_path"
install -m 644 assets/prod/t3-black-web-icon-512x512.png "$icon_path"

cat > "$desktop_path" <<EOF
[Desktop Entry]
Name=T3 Code (Fork)
Comment=Local build of $(git rev-parse --abbrev-ref HEAD) @ $(git rev-parse --short HEAD)
Exec="$app_path" %U
Icon=t3code-fork
Terminal=false
Type=Application
Categories=Development;
EOF

update-desktop-database "$(dirname "$desktop_path")" 2>/dev/null || true
echo "Installed $app_path ($(git rev-parse --short HEAD))"

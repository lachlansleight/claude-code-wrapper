#!/bin/bash
# Build Sultana (Release) and install it as a normal app, so it runs
# without Xcode open.
#
#   sultana-app/macos/install.sh              # build, install to /Applications, open it
#   sultana-app/macos/install.sh --dest DIR   # install somewhere else
#   sultana-app/macos/install.sh --no-open    # don't launch it afterwards
#
# Needs Xcode installed (for xcodebuild), not running. The build goes to
# sultana-app/macos/build/ (gitignored).

set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
dest="/Applications"
open_after=1
while [ $# -gt 0 ]; do
  case "$1" in
    --dest) dest="$2"; shift 2 ;;
    --no-open) open_after=0; shift ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

app_name="Sultana.app"
# The app was called Sultana Dock before; replace that copy too.
old_installed="$dest/Sultana Dock.app"
built="$here/build/Build/Products/Release/$app_name"
installed="$dest/$app_name"

# The Node release the bridge ships with (node.env), downloaded once.
SULTANA_NODE="$("$here/bridge/fetch-node.sh")"
export SULTANA_NODE

echo "Building $app_name (Release)…"
log="$here/build/xcodebuild.log"
mkdir -p "$here/build"
if ! xcodebuild -project "$here/SultanaDock.xcodeproj" -scheme Sultana -configuration Release \
    -derivedDataPath "$here/build" build >"$log" 2>&1; then
  grep -E ': error: ' "$log" | sort -u >&2 || true
  echo "Build failed; full log: $log" >&2
  exit 1
fi

# Quit a copy already running from the install location before replacing it.
for copy in "$installed" "$old_installed"; do
  if pgrep -f "$copy/Contents/MacOS/" >/dev/null; then
    echo "Quitting the running copy of $(basename "$copy") in ${dest}…"
    pkill -f "$copy/Contents/MacOS/" || true
    sleep 1
  fi
done

mkdir -p "$dest"
rm -rf "$installed"
if [ -d "$old_installed" ]; then
  echo "Removing the old $(basename "$old_installed")"
  rm -rf "$old_installed"
fi
ditto "$built" "$installed"
# Icon Services caches an app's icon by the bundle's modification date,
# which ditto copies from the build; bump it so Finder and the Dock pick
# up a changed icon rather than showing the old one from the cache.
touch "$installed"
echo "Installed: $installed"

if [ "$open_after" = 1 ]; then
  open "$installed"
fi

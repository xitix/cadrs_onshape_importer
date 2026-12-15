#!/usr/bin/env bash
# Build the cadrs Onshape Importer AppImage from the full cadrs fork checkout
# kept in sources/cadrs-fork and copy the result into builds/.
#
#   scripts/build-appimage.sh
#
# Environment overrides:
#   CADRS_SRC   full cadrs checkout (default: sources/cadrs-fork)
#   OVERLAY_SNAPSHOT=0   do not copy sources/importer over the checkout first
#   SKIP_TESTS=1         passed through to tools/onshape/build.sh
#   CADRS_OFFLINE=1      add cargo --offline
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
SRC="${CADRS_SRC:-$REPO/sources/cadrs-fork}"
OUT="${CADRS_BUILD_OUT:-$REPO/builds}"
SNAP="$REPO/sources/importer"

if [[ ! -d "$SRC/tools/onshape" ]]; then
  echo "missing full cadrs source checkout: $SRC" >&2
  echo "Clone the build source first:" >&2
  echo "  git clone --branch onshape-importer-v0.1.10 https://github.com/xitix/cadrs.git \"$SRC\"" >&2
  exit 1
fi
if [[ ! -d "$SRC/tools/onshape/desktop/node_modules/electron" ]]; then
  echo "missing app dependencies in $SRC/tools/onshape/desktop/node_modules" >&2
  echo "Run: (cd \"$SRC/tools/onshape/desktop\" && npm ci --no-audit --no-fund)" >&2
  exit 1
fi
for tool in node npm cargo rsync; do
  command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 1; }
done

if [[ "${OVERLAY_SNAPSHOT:-1}" != "0" ]]; then
  echo "==> overlaying the preserved importer sources from sources/importer"
  rsync -a "$SNAP/tools/onshape/" "$SRC/tools/onshape/"
  rsync -a "$SNAP/crates/cadrs_onshape/" "$SRC/crates/cadrs_onshape/"
fi

export ELECTRON_BUILDER_CACHE="${ELECTRON_BUILDER_CACHE:-$OUT/.cache/electron-builder}"
export npm_config_cache="${npm_config_cache:-$OUT/.cache/npm}"
mkdir -p "$OUT/logs" "$ELECTRON_BUILDER_CACHE" "$npm_config_cache"
STAMP="$(date +%Y%m%d-%H%M%S)"
LOG="$OUT/logs/build-$STAMP.log"

echo "==> building from $SRC (log: $LOG)"
( cd "$SRC" && tools/onshape/build.sh ) 2>&1 | tee "$LOG"

VERSION="$(node -p "require('$SNAP/tools/onshape/desktop/package.json').version")"
DATE="$(date +%Y%m%d)"
ART="$(ls -t "$SRC"/tools/onshape/desktop/dist/"cadrs Onshape Importer-${VERSION}"*.AppImage 2>/dev/null | head -1 || true)"
if [[ -z "$ART" ]]; then
  echo "build finished but no AppImage for version $VERSION was found in $SRC/tools/onshape/desktop/dist" >&2
  exit 1
fi
OUTFILE="$OUT/cadrs_onshape_importer-${VERSION}-local-${DATE}.AppImage"
cp "$ART" "$OUTFILE"
( cd "$OUT" && sha256sum "$(basename "$OUTFILE")" > "$(basename "$OUTFILE").sha256" )
echo "==> copied $ART -> $OUTFILE"
sha256sum "$OUTFILE"

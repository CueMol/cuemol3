#!/usr/bin/env bash
# Cross-platform packaging orchestration for the tritium app. Pass the
# electron-builder platform/arch flags as arguments, for example:
#   package.sh --mac --arm64
#   package.sh --win --x64
#   package.sh --linux --x64
#
# Steps: stage runtime + monorepo deps -> electron-vite build -> electron-builder,
# injecting the bundle version from the master QM_VERSION (src/_version.h).
#
# CUEMOL_PLUGINS names the native plugins of libcuemol2 to put into the package
# (space separated; none by default). CUEMOL_PLUGINS=pybr makes the variant
# with the embedded Python, whose installer carries "-py" in its name.
#
# @cuemol/core is a devDependency of react-gui, so electron-builder does not walk
# the workspace symlink -- no symlink manipulation is needed.
set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "Usage: $(basename "$0") <electron-builder platform flags>  (e.g. --mac --arm64)" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
REACT_GUI="$REPO_ROOT/react-gui"

# --- 1. stage runtime + monorepo deps ---------------------------------------
COLLECT_ARGS=()
WITH_PYTHON=0
for plugin in ${CUEMOL_PLUGINS:-}; do
  COLLECT_ARGS+=(--with-plugin "$plugin")
  if [ "$plugin" = "pybr" ]; then
    WITH_PYTHON=1
  fi
done
bash "$SCRIPT_DIR/collect-cuemol2-runtime.sh" ${COLLECT_ARGS[@]+"${COLLECT_ARGS[@]}"}

# --- 2. electron-vite build -------------------------------------------------
# CUEMOL_RELEASE=1 flips the __DEV_UI__ compile-time flag off (see
# react-gui/electron.vite.config.ts), so developer-only UI -- currently the
# Component Catalog sidebar view -- is not built into a shipped bundle.
cd "$REACT_GUI"
CUEMOL_RELEASE=1 pnpm exec electron-vite build
# The engine bundle `tritium_cli --headless` loads (out/headless/, shipped with out/).
CUEMOL_RELEASE=1 pnpm exec vite build -c vite.headless.config.ts
# tritium_cli, bundled into ../cli/dist/ (shipped through extraResources).
pnpm --filter @cuemol/tritium-cli run build

# --- 3. electron-builder ----------------------------------------------------
# Derive the bundle version from the master QM_VERSION (single source of truth:
# src/_version.h, maintained by bump-my-version). electron-builder requires valid
# semver, so map the 4-part QM_VERSION (major.minor.patch.build) to a 3-part
# version + a separate buildVersion (-> CFBundleVersion / FileVersion).
VERSION_FILE="$REPO_ROOT/../src/_version.h"
QM_VERSION="$(grep '#define QM_VERSION' "$VERSION_FILE" | sed 's/.*"\(.*\)".*/\1/')"
# CM_VERSION_OVERRIDE packages under another version, to try the self-updater
# against a build that looks older or newer than the latest release.
if [ -n "${CM_VERSION_OVERRIDE:-}" ]; then
  echo "package: CM_VERSION_OVERRIDE=$CM_VERSION_OVERRIDE (instead of $QM_VERSION)"
  QM_VERSION="$CM_VERSION_OVERRIDE"
fi
SEMVER="$(printf '%s' "$QM_VERSION" | cut -d. -f1-3)"
BUILD_NO="$(printf '%s' "$QM_VERSION" | cut -d. -f4)"
echo "package: QM_VERSION=$QM_VERSION -> version=$SEMVER buildVersion=${BUILD_NO:-<none>}"

# The artifact filenames want all four parts, which ${version} cannot give them
# (it is the semver above). electron-builder expands ${env.CM_FULL_VERSION} in
# artifactName / dmg.title, so export the unsplit value for it.
export CM_FULL_VERSION="$QM_VERSION"

# The app's updater compares all four parts (a build-only bump is a release
# here), so the full version also goes into the packaged package.json.
EB_ARGS=("$@" --config.extraMetadata.version="$SEMVER" --config.extraMetadata.cuemolVersion="$QM_VERSION")
if [ -n "$BUILD_NO" ]; then
  EB_ARGS+=(--config.buildVersion="$BUILD_NO")
fi
# The Python variant: the same names as in electron-builder.yml with "-py"
# inside the fixed part, so the installer patterns of the self-updater for the
# standard app (updater/src/release.ts ASSET_PATTERNS) never match them, and an
# app with the pybr plugin finds its own installer (PYTHON_ASSET_PATTERNS).
if [ "$WITH_PYTHON" = "1" ]; then
  EB_ARGS+=(
    '--config.win.artifactName=${productName}-${env.CM_FULL_VERSION}-Windows-x64-py-Setup.${ext}'
    '--config.mac.artifactName=${productName}-${env.CM_FULL_VERSION}-macOS-arm64-py-Installer.${ext}'
    '--config.linux.artifactName=${productName}-${env.CM_FULL_VERSION}-Linux-x64-py.${ext}'
  )
fi
pnpm exec electron-builder "${EB_ARGS[@]}"

echo "package: done ($*)."

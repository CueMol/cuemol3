#!/bin/bash
# Provision the Python runtime the pybr native plugin embeds: BASEDIR/python.
#
# usage: run.sh BASEDIR RUNNER_OS RUNNER_ARCH   (macOS ARM64 | macOS X64 | Linux X64)
#
# The runtime is a python-build-standalone "install_only" archive (relocatable,
# libpython as a shared library) plus NumPy. build_libcuemol2_posix/run.sh
# builds the pybr plugin when EMBED_PYTHON_ROOT points at this directory.
set -eux

# Versions and checksums are defined in build_scripts/deplibs.env
. "$(cd "$(dirname "$0")/.."; pwd)/deplibs.env"

BASEDIR=$1
RUNNER_OS=$2
RUNNER_ARCH=$3

case "${RUNNER_OS}_${RUNNER_ARCH}" in
    macOS_ARM64) TRIPLE=aarch64-apple-darwin;      SHA256=$EMBED_PYTHON_SHA256_MACOS_ARM64 ;;
    macOS_X64)   TRIPLE=x86_64-apple-darwin;       SHA256=$EMBED_PYTHON_SHA256_MACOS_X64 ;;
    Linux_X64)   TRIPLE=x86_64-unknown-linux-gnu;  SHA256=$EMBED_PYTHON_SHA256_LINUX_X64 ;;
    *) echo "download_embed_python: unsupported platform ${RUNNER_OS} ${RUNNER_ARCH}" >&2; exit 1 ;;
esac

DEST=$BASEDIR/python
# The stamp names everything that decides the content, so a version bump
# replaces an older runtime and an up-to-date one is left alone.
STAMP="cpython-${EMBED_PYTHON_VER}+${EMBED_PYTHON_PBS_TAG}-${TRIPLE} numpy-${EMBED_PYTHON_NUMPY_VER}"
if [ -f "$DEST/.cuemol_embed_python" ] && [ "$(cat "$DEST/.cuemol_embed_python")" = "$STAMP" ]; then
    echo "download_embed_python: $DEST is up to date ($STAMP)"
    exit 0
fi

TMPDIR=$BASEDIR/tmp
mkdir -p "$TMPDIR"
cd "$TMPDIR"

TGZ="cpython-${EMBED_PYTHON_VER}+${EMBED_PYTHON_PBS_TAG}-${TRIPLE}-install_only.tar.gz"
# '+' must be percent-encoded in the URL path.
URL="https://github.com/astral-sh/python-build-standalone/releases/download/${EMBED_PYTHON_PBS_TAG}/${TGZ//+/%2B}"
curl -fsSL --retry 3 --connect-timeout 20 -o "$TGZ" "$URL"
echo "${SHA256}  ${TGZ}" | shasum -a 256 -c -

# The archive unpacks to ./python
rm -rf embed_python_stage
mkdir embed_python_stage
tar xzf "$TGZ" -C embed_python_stage

PY=embed_python_stage/python/bin/python3
"$PY" -m pip install --no-cache-dir --disable-pip-version-check \
    --only-binary=:all: "numpy==${EMBED_PYTHON_NUMPY_VER}"
"$PY" -c "import numpy, sys; print(sys.version); print('numpy', numpy.__version__)"

rm -rf "$DEST"
mv embed_python_stage/python "$DEST"
rmdir embed_python_stage
rm -f "$TGZ"
echo "$STAMP" > "$DEST/.cuemol_embed_python"

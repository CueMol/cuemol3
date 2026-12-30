#!/bin/bash
#
# What the manylinux_2_28 container lacks for a libcuemol2 build, for the
# portable Linux jobs of build_linux.yml (cuetty and the headless tritium_cli).
#
# EL8 ships bison 3.0.4 and flex 2.6.1, below what libcuemol2 requires
# (3.7.4 / 2.6.4); both are only used to generate parsers at build time, so
# they are built here and never shipped.
#
# Run as a workflow step: it adds to $GITHUB_PATH for the steps after it.
#

set -eux
dnf install -y wget bzip2 xz xz-devel perl m4
command -v ninja || pipx install ninja
command -v cmake || pipx install cmake
echo "$HOME/.local/bin" >> "$GITHUB_PATH"
# libcuemol2's configure needs a Python >= 3.8 interpreter (code
# generation); the image's own python3 is older.
echo "/opt/python/cp312-cp312/bin" >> "$GITHUB_PATH"
# The checkout belongs to the runner user, not the container's root;
# the build reads the commit id with git (version.hpp).
git config --global --add safe.directory "$GITHUB_WORKSPACE"
. "$GITHUB_WORKSPACE/build_scripts/deplibs.env"
cd /tmp
curl -fsSL --retry 3 --connect-timeout 20 -o bison.tar.xz \
  "${THIRDPARTY_MIRROR_URL}/bison-${BISON_VER}.tar.xz"
echo "${BISON_SHA256}  bison.tar.xz" | sha256sum -c -
tar xJf bison.tar.xz
(cd "bison-${BISON_VER}" && ./configure --prefix=/usr/local && make -j4 && make install)
curl -fsSL --retry 3 -o flex.tar.gz https://github.com/westes/flex/releases/download/v2.6.4/flex-2.6.4.tar.gz
tar xzf flex.tar.gz
# _GNU_SOURCE: glibc 2.28 declares reallocarray() only with it, and
# gcc 14 rejects flex's implicit declaration.
(cd flex-2.6.4 && CFLAGS="-O2 -D_GNU_SOURCE" ./configure --prefix=/usr/local && make -j4 && make install)
gcc --version
cmake --version
bison --version
flex --version

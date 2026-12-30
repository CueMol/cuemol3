#!/bin/bash
#
# Package the portable Linux build of the headless console (tritium_cli
# --headless): one tarball that runs where it is unpacked, on a compute node
# with no display, no GPU and no root.
#
#   tritium_cli-<version>-linux-x64/
#     bin/tritium_cli                         sh: lib/node lib/tritium_cli.mjs --headless
#     lib/node                                the Node.js that built it
#     lib/tritium_cli.mjs                     the command line (tritium/cli)
#     lib/headless/headless.cjs               the engine bundle (tritium/react-gui)
#     lib/node_modules/@cuemol/core/          the native addon, and what loads it
#     lib/node_modules/{bindings,file-uri-to-path}/
#     lib/libcuemol2.so*, libboost_*.so*
#     share/sysconfig_cuemol3.xml, sysconfig.xml, data/, icc_profiles/
#
# The places are a contract with the code: tritium_cli.mjs looks for the
# bundle in ./headless (tritium/cli/src/headless.ts), the bundle for the
# sysconfig in ../../share (headlessTransport.ts), and the addon for
# libcuemol2 in <addon>/build/lib (its rpath, $ORIGIN/../lib), which is a
# link back to lib/ here. See docs/architecture/headless-cli.md.
#
# usage: package_headless_linux.sh <install_prefix> <out_dir> <version>
#   install_prefix: where libcuemol2 was installed (.../cuemol2)
#

set -eux

if [ -z "${3:-}" ]; then
    echo "usage: package_headless_linux.sh <install_prefix> <out_dir> <version>"
    exit 1
fi

PREFIX=$1
OUTDIR=$2
VERSION=$3
REPOS_DIR=$(cd "$(dirname "$0")/.."; pwd)
TRITIUM=$REPOS_DIR/tritium
CORE=$TRITIUM/core

NAME=tritium_cli-$VERSION-linux-x64
STAGE=$OUTDIR/$NAME

rm -rf "$STAGE"
mkdir -p "$STAGE/bin" "$STAGE/lib/headless" "$STAGE/share"
MODULES=$STAGE/lib/node_modules
mkdir -p "$MODULES/@cuemol/core/src" "$MODULES/@cuemol/core/build/Release"

# --- the engine: libcuemol2, its data, the addon -----------------------------
cp -P "$PREFIX"/lib/libcuemol2.so* "$STAGE/lib/"
cp -P "$PREFIX"/lib/libboost_*.so* "$STAGE/lib/"
cp "$PREFIX/share/sysconfig_cuemol3.xml" "$PREFIX/share/sysconfig.xml" "$STAGE/share/"
cp -R "$PREFIX/share/data" "$STAGE/share/"
if [ -d "$PREFIX/share/icc_profiles" ]; then
    cp -R "$PREFIX/share/icc_profiles" "$STAGE/share/"
fi

# Only what the CommonJS entry needs at run time (as the app's packaging does).
cp "$CORE/package.json" "$MODULES/@cuemol/core/package.json"
cp "$CORE/src/index.cjs" "$MODULES/@cuemol/core/src/index.cjs"
cp "$CORE/build/Release/cuemol_internal.node" "$MODULES/@cuemol/core/build/Release/"
# The addon's rpath is $ORIGIN/../lib: point that at the one copy of the libraries.
ln -s ../../../.. "$MODULES/@cuemol/core/build/lib"

BINDINGS_DIR=$(cd "$CORE" && node -p "require('path').dirname(require.resolve('bindings/package.json'))")
FUP_DIR=$(cd "$BINDINGS_DIR" && node -p "require('path').dirname(require.resolve('file-uri-to-path/package.json'))")
cp -RL "$BINDINGS_DIR" "$MODULES/bindings"
cp -RL "$FUP_DIR" "$MODULES/file-uri-to-path"

# --- the JavaScript: the command line and the engine bundle ------------------
cp "$TRITIUM/cli/dist/tritium_cli.mjs" "$STAGE/lib/"
cp "$TRITIUM/react-gui/out/headless/headless.cjs" "$STAGE/lib/headless/"

# --- Node itself, and the command --------------------------------------------
cp "$(command -v node)" "$STAGE/lib/node"

# exec, so that Ctrl-C reaches Node alone. --headless always: there is no app
# here for the command line to talk to.
cat > "$STAGE/bin/tritium_cli" <<'WRAPPER'
#!/bin/sh
# tritium_cli: CueMol3's console with no window (packaged by package_headless_linux.sh).
self=$0
while [ -L "$self" ]; do
  link=$(readlink "$self")
  case $link in
    /*) self=$link ;;
    *) self=$(dirname "$self")/$link ;;
  esac
done
dir=$(cd "$(dirname "$self")" && pwd)
exec "$dir/../lib/node" "$dir/../lib/tritium_cli.mjs" --headless "$@"
WRAPPER
chmod 755 "$STAGE/bin/tritium_cli"

cp "$TRITIUM/cli/HEADLESS.md" "$STAGE/README.md"

# Debug symbols are not shipped. Node is left as it was released.
find "$STAGE/lib" -maxdepth 1 -type f -name '*.so*' -exec strip --strip-unneeded {} +
strip --strip-unneeded "$MODULES/@cuemol/core/build/Release/cuemol_internal.node"

tar czf "$OUTDIR/$NAME.tar.gz" -C "$OUTDIR" "$NAME"
ls -lh "$OUTDIR/$NAME.tar.gz"

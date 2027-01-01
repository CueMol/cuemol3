#!/usr/bin/env bash
# Mirror the native plugins of a libcuemol2 install into the addon build tree.
#
# usage: sync_native_plugins.sh <libcuemol2 lib dir> <addon build/lib dir>
#
# libcuemol2 loads plugins from <its own directory>/plugins/<name>/ (see
# docs/architecture/native-plugin.md). The addon runs the copy of libcuemol2
# in build/lib/, so the plugins have to sit next to that copy.
#
# Each plugin directory is copied, except a "python" entry (the runtime the
# pybr plugin embeds, >100 MB), which is linked instead: this tree is for
# development, and packaging stages the real files. The plugin library itself
# is always a copy -- through a symlink its @loader_path / $ORIGIN would point
# back into the install prefix and pull in a second libcuemol2.
set -euo pipefail

SRC_LIBDIR=$1
DEST_LIBDIR=$2

rm -rf "$DEST_LIBDIR/plugins"
# libpython used to be copied here when libcuemol2 itself linked it.
rm -f "$DEST_LIBDIR"/libpython*

[ -d "$SRC_LIBDIR/plugins" ] || exit 0

for plugdir in "$SRC_LIBDIR"/plugins/*/; do
    [ -d "$plugdir" ] || continue
    name=$(basename "$plugdir")
    dest="$DEST_LIBDIR/plugins/$name"
    mkdir -p "$dest"
    for entry in "$plugdir"*; do
        [ -e "$entry" ] || continue
        base=$(basename "$entry")
        if [ "$base" = "python" ]; then
            ln -s "$(cd "$entry" && pwd)" "$dest/python"
        else
            cp -R "$entry" "$dest/"
        fi
    done
    echo "native plugin: $name -> $dest"
done

#!/bin/bash
#
# Check the portable Linux tarball of the headless console on the machine
# (container) it runs on: unpack it and use it with no LD_LIBRARY_PATH, as a
# user on a cluster node would, through a link to the command.
#
#   - the engine starts and says its version;
#   - a structure is loaded, ray-traced and saved, in the native dialect and
#     from a PyMOL script, and stdout carries the commands' output alone;
#   - an image export that needs a display is refused, not crashed on.
#
# usage: check_headless_portable.sh <tarball> <structure.pdb>
#

set -eux

if [ -z "${2:-}" ]; then
    echo "usage: check_headless_portable.sh <tarball> <structure.pdb>"
    exit 1
fi

TARBALL=$1
PDB=$2

unset LD_LIBRARY_PATH
WORK=$(mktemp -d)
tar xzf "$TARBALL" -C "$WORK"
mkdir "$WORK/bin" "$WORK/run"
ln -s "$(ls -d "$WORK"/tritium_cli-*/bin/tritium_cli)" "$WORK/bin/tritium_cli"
CLI=$WORK/bin/tritium_cli
cd "$WORK/run"

"$CLI" --version

# Native dialect: render, then save (save_scene comes last in a submission).
"$CLI" "$PDB" -c 'render out.png, 64, 36; save_scene out.qsc' > stdout.txt
cat stdout.txt
# A 64x36 PNG of the background alone is ~100 bytes.
SIZE=$(wc -c < out.png)
if [ "$SIZE" -lt 500 ]; then
    echo "ERROR: out.png is $SIZE bytes; the molecule seems to be missing" >&2
    exit 1
fi
test -s out.qsc
if grep -v -E '^(objId|path|width|height|unit|seconds): ' stdout.txt; then
    echo "ERROR: something other than command output went to stdout" >&2
    exit 1
fi

# A scene and a script together, in another dialect.
printf 'ray 64,36\npng pml.png\nquit\n' > s.pml
"$CLI" out.qsc s.pml
test -s pml.png

# No display: an image export is an error that names `render`, not a crash.
if "$CLI" out.qsc -c 'export_scene gl.png' > refused.txt 2>&1; then
    echo "ERROR: an image export without a display did not fail" >&2
    exit 1
fi
grep -q render refused.txt
test ! -e gl.png

echo "check_headless_portable: OK"

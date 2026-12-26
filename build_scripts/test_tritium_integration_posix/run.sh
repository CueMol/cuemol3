#!/bin/sh
#
# Integration tests of tritium/react-gui: the worker engine on the real native
# addon. Needs libcuemol2 installed and tritium/core built.
# usage: run.sh deplibs_dir
#

set -eux

BASEDIR=$1
# Same install location rule as test_tritium_core_posix/run.sh.
OUTDIR="${OUT_DIR:-$BASEDIR}"

REPOS_DIR=$(cd $(dirname $0)/../..; pwd)
WORKSPACE=${GITHUB_WORKSPACE:-$REPOS_DIR}

INST_PATH=$OUTDIR/cuemol2

cd $WORKSPACE/tritium/react-gui
env LD_LIBRARY_PATH=$INST_PATH/lib \
    pnpm run test:integration

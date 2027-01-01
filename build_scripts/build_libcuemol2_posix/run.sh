#!/bin/bash
#
# build script for libcuemol2 in posix (and Windows Git Bash)
# usage: run.sh deplibs_dir [Debug]
#

# Dependency versions are defined in build_scripts/deplibs.env
. "$(cd "$(dirname "$0")/.."; pwd)/deplibs.env"

usage()
{
    echo "usage: run.sh deplibs_dir [Debug]"
    exit 1
}

if [ -z "${1:-}" ]; then
   usage
fi

set -eux

# Detect Windows (Git Bash / MSYS2)
IS_WINDOWS=false
if [[ -n "${MSYSTEM:-}" || "$OSTYPE" == msys* ]]; then
    IS_WINDOWS=true
fi

# Normalize BASEDIR: convert Windows paths (c:\...) to POSIX (/c/...)
if $IS_WINDOWS; then
    BASEDIR=$(cygpath -u "$1")
else
    BASEDIR=$1
fi

# deps root (BASEDIR) is shared; build/install root (OUTDIR) can be per-checkout.
# OUT_DIR unset falls back to BASEDIR, preserving the original/CI behavior.
if $IS_WINDOWS && [ -n "${OUT_DIR:-}" ]; then
    OUTDIR=$(cygpath -u "$OUT_DIR")
else
    OUTDIR="${OUT_DIR:-$BASEDIR}"
fi

REPOS_DIR=$(cd $(dirname $0)/../..; pwd)
WORKSPACE=${GITHUB_WORKSPACE:-$REPOS_DIR}
DEBUG_FLAG=${2:-}
NCPU=8

CMAKE_OPT=""
if [ "${GITHUB_WORKSPACE+foo}" ] && command -v sccache > /dev/null; then
    CMAKE_SCCACHE_OPT="-DCMAKE_C_COMPILER_LAUNCHER=sccache -DCMAKE_CXX_COMPILER_LAUNCHER=sccache"
else
    CMAKE_SCCACHE_OPT=""
fi

# Windows: use the Windows-specific GLEW bundle version
if $IS_WINDOWS; then
    GLEW_VER=$GLEW_VER_WINDOWS
fi

# Build
BUILD_DIR=$OUTDIR/build_libcuemol2
mkdir -p $BUILD_DIR
cd $BUILD_DIR

if [ $DEBUG_FLAG = "Debug" ]; then
    BUILD_TYPE=Debug
else
    BUILD_TYPE=Release
fi

# Python embed = build the pybr native plugin. It is built when
# EMBED_PYTHON_ROOT names the runtime to embed (build_scripts/download_embed_python
# provisions one). Windows has no Python bindings without it.
if $IS_WINDOWS && [ -n "${EMBED_PYTHON_ROOT:-}" ]; then
    EMBED_PYTHON_ROOT=$(cygpath -u "$EMBED_PYTHON_ROOT")
fi
if [ "${CUEMOL2_CLI_ONLY:-OFF}" = "ON" ] || { $IS_WINDOWS && [ ! -d "${EMBED_PYTHON_ROOT:-}" ]; }; then
    BUILD_PYTHON_BINDINGS=OFF
    ENABLE_PYTHON_EMBED=OFF
    PYTHON_OPT="-DBUILD_PYTHON_BINDINGS=OFF -DBUILD_PYTHON_MODULE=OFF"
else
    if [ -d "${EMBED_PYTHON_ROOT:-}" ]; then
        ENABLE_PYTHON_EMBED=ON
        PYTHON_ROOT=$EMBED_PYTHON_ROOT
        echo "Using PYTHON_ROOT=$EMBED_PYTHON_ROOT"
    else
        PYTHON_ROOT=$(python3 -c 'import sys;import pathlib; print(pathlib.Path(sys.executable).parent.parent)')
        echo "Found PYTHON_ROOT=$PYTHON_ROOT"
        ENABLE_PYTHON_EMBED=OFF
    fi
    echo "ENABLE_PYTHON_EMBED=$ENABLE_PYTHON_EMBED"
    BUILD_PYTHON_BINDINGS=ON
    if $IS_WINDOWS; then
        # CMake wants c:/... paths.
        PYTHON_ROOT=$(cygpath -m "$PYTHON_ROOT")
    fi
    PYTHON_OPT="-DBUILD_PYTHON_BINDINGS=$BUILD_PYTHON_BINDINGS \
                -DENABLE_PYTHON_EMBED=$ENABLE_PYTHON_EMBED \
                -DPython3_ROOT_DIR=$PYTHON_ROOT"
    if [ "$ENABLE_PYTHON_EMBED" = "ON" ]; then
        # Name the artifacts of the runtime to embed outright: FindPython only
        # searches for the Python versions its CMake release knows about, and
        # the runtime may be newer than that.
        if $IS_WINDOWS; then
            # Windows layout: the interpreter at the top level, the import
            # library in libs/, the headers directly in include/.
            EMBED_PY_EXE="$PYTHON_ROOT/python.exe"
            EMBED_PY_XY=$("$EMBED_PY_EXE" -c 'import sys; print("%d%d" % sys.version_info[:2])' | tr -d '\r')
            EMBED_PY_INC="$PYTHON_ROOT/include"
            EMBED_PY_LIB="$PYTHON_ROOT/libs/python${EMBED_PY_XY}.lib"
            EMBED_NP_INC=$(cygpath -m "$("$EMBED_PY_EXE" -c 'import numpy; print(numpy.get_include())' | tr -d '\r')")
        else
            EMBED_PY_EXE="$PYTHON_ROOT/bin/python3"
            EMBED_PY_XY=$("$EMBED_PY_EXE" -c 'import sys; print("%d.%d" % sys.version_info[:2])')
            EMBED_PY_INC="$PYTHON_ROOT/include/python${EMBED_PY_XY}"
            if [ "$(uname -s)" = "Darwin" ]; then
                EMBED_PY_LIB="$PYTHON_ROOT/lib/libpython${EMBED_PY_XY}.dylib"
            else
                EMBED_PY_LIB="$PYTHON_ROOT/lib/libpython${EMBED_PY_XY}.so"
            fi
            EMBED_NP_INC=$("$EMBED_PY_EXE" -c 'import numpy; print(numpy.get_include())')
        fi
        PYTHON_OPT="$PYTHON_OPT \
                -DPython3_EXECUTABLE=$EMBED_PY_EXE \
                -DPython3_INCLUDE_DIR=$EMBED_PY_INC \
                -DPython3_LIBRARY=$EMBED_PY_LIB \
                -DPython3_NumPy_INCLUDE_DIR=$EMBED_NP_INC"
    fi
fi

BUILD_NODEJS_BINDINGS=ON
ENABLE_TYPESCRIPT=ON
BUILD_XPCJS_BINDINGS=ON
BUILD_TESTS=ON
REQUIRE_LIBLZMA=OFF

# CUEMOL2_CLI_ONLY=ON: just libcuemol2 for cuetty (the portable Linux tarball,
# built in a manylinux container): no Python (see above) / node.js / XPCOM
# bindings, no tests. LibLZMA becomes required, since the GUI saves scenes as
# QDF1 + xz by default and a build without it cannot read their embedded data.
if [ "${CUEMOL2_CLI_ONLY:-OFF}" = "ON" ]; then
    BUILD_NODEJS_BINDINGS=OFF
    ENABLE_TYPESCRIPT=OFF
    BUILD_XPCJS_BINDINGS=OFF
    BUILD_TESTS=OFF
    REQUIRE_LIBLZMA=ON
    # CUEMOL2_NODEJS_BINDINGS=ON on top of it: the node.js binding and the
    # TypeScript wrappers too, for the portable headless tritium_cli (still no
    # Python, no XPCOM, no tests).
    if [ "${CUEMOL2_NODEJS_BINDINGS:-OFF}" = "ON" ]; then
        BUILD_NODEJS_BINDINGS=ON
        ENABLE_TYPESCRIPT=ON
    fi
fi

# Windows-specific cmake flags: compiler (see win_cc.sh), Perl without spaces
# in path, LibLZMA. cl.exe is still needed on PATH even with clang-cl: it is
# the preprocessor of the wrapper generator and the GLSL step.
if $IS_WINDOWS; then
    . "$REPOS_DIR/build_scripts/win_cc.sh"
    WIN_OPT="$WIN_CC_OPT \
             -DPERL_EXECUTABLE=C:/Strawberry/perl/bin/perl.exe \
             -DLibLZMA_ROOT=$BASEDIR/xz-$LZMA_VER"
else
    WIN_OPT=""
fi

# Install location
CMAKE_INSTALL_PREFIX=$OUTDIR/cuemol2

CMAKE_PREFIX_PATH="$BASEDIR"
ls -la $BASEDIR

# GENERATOR="Unix Makefiles"
GENERATOR="Ninja"

cmake -G "$GENERATOR" \
      -S ${WORKSPACE} -B $BUILD_DIR \
      $CMAKE_OPT \
      $CMAKE_SCCACHE_OPT \
      $WIN_OPT \
      -DCMAKE_INSTALL_PREFIX=$CMAKE_INSTALL_PREFIX \
      -DCMAKE_PREFIX_PATH=$CMAKE_PREFIX_PATH \
      -DBoost_ROOT=$BASEDIR/boost_$BOOST_VER \
      -DCGAL_DIR=$BASEDIR/CGAL-$CGAL_VER/lib/cmake/CGAL/ \
      -DFFTW_ROOT=$BASEDIR/fftw-$FFTW_VER \
      -DLCMS2_ROOT=$BASEDIR/lcms2-$LCMS2_VER \
      -DGLEW_ROOT=$BASEDIR/glew-$GLEW_VER \
      -DTBB_DIR=$BASEDIR/tbb-$TBB_VER/lib/cmake/TBB \
      -Dembree_DIR=$BASEDIR/embree-$EMBREE_VER/lib/cmake/embree-$EMBREE_VER \
      -Dumbreon_DIR=$BASEDIR/umbreon/lib/cmake/umbreon \
      -DMeshMS_DIR=$BASEDIR/meshms/lib/cmake/MeshMS \
      -DOpenImageDenoise_DIR=$BASEDIR/oidn-$OIDN_VER/lib/cmake/OpenImageDenoise-$OIDN_VER \
      $PYTHON_OPT \
      -DBUILD_NODEJS_BINDINGS=$BUILD_NODEJS_BINDINGS \
      -DENABLE_TYPESCRIPT=$ENABLE_TYPESCRIPT \
      -DBUILD_XPCJS_BINDINGS=$BUILD_XPCJS_BINDINGS \
      -DREQUIRE_LIBLZMA=$REQUIRE_LIBLZMA \
      -DENABLE_TBB=${ENABLE_TBB:-ON} \
      -DENABLE_UMBREON=${ENABLE_UMBREON:-OFF} \
      -DENABLE_MESHMS=${ENABLE_MESHMS:-OFF} \
      -DCGAL_DO_NOT_WARN_ABOUT_CMAKE_BUILD_TYPE=TRUE \
      -DCMAKE_BUILD_TYPE=$BUILD_TYPE \
      -DCGAL_DISABLE_GMP=TRUE \
      -DCGAL_HEADER_ONLY=TRUE \
      -DBUILD_TESTS=$BUILD_TESTS \
      -DCMAKE_INSTALL_LIBDIR=lib

cmake --build $BUILD_DIR --parallel --config $BUILD_TYPE
# ctest --test-dir $BUILD_DIR --output-on-failure
cmake --install $BUILD_DIR --config $BUILD_TYPE

# Copy dependent shared libs (posix only; Windows DLLs are handled separately)
if ! $IS_WINDOWS; then
    cp $BASEDIR/boost_$BOOST_VER/lib/lib* $OUTDIR/cuemol2/lib/
fi

# Python embed: the runtime goes into the pybr plugin directory, which holds
# everything the plugin needs (docs/architecture/native-plugin.md). lib/python
# is where older builds put it; remove a leftover copy.
# On Windows the CMake install step puts the (trimmed) runtime there itself
# (src/pybr/CMakeLists.txt), so that build_libcuemol2_win.bat gets it too.
rm -rf "$OUTDIR/cuemol2/lib/python"
if [ "$ENABLE_PYTHON_EMBED" = "ON" ] && ! $IS_WINDOWS; then
    EMBED_PY_DEST="$OUTDIR/cuemol2/lib/plugins/pybr/python"
    rm -rf "$EMBED_PY_DEST"
    cp -R "$EMBED_PYTHON_ROOT" "$EMBED_PY_DEST"
    # Trim what an embedded interpreter never uses. This copy is what the app
    # packages ship (the build itself uses EMBED_PYTHON_ROOT, untouched): the
    # launchers and pip (the interpreter runs inside libcuemol2), the C
    # headers and static config, Tcl/Tk with tkinter/idle, and the test suite.
    EMBED_PY_STDLIB="$EMBED_PY_DEST/lib/python${EMBED_PY_XY}"
    rm -rf "$EMBED_PY_DEST/bin" "$EMBED_PY_DEST/include" "$EMBED_PY_DEST/share" \
           "$EMBED_PY_DEST/lib/pkgconfig" "$EMBED_PY_DEST"/lib/libpython*.tbd.in \
           "$EMBED_PY_DEST"/lib/libtcl* "$EMBED_PY_DEST"/lib/libtk* \
           "$EMBED_PY_DEST"/lib/tcl* "$EMBED_PY_DEST"/lib/tk* \
           "$EMBED_PY_DEST"/lib/itcl* "$EMBED_PY_DEST"/lib/thread* \
           "$EMBED_PY_STDLIB/ensurepip" "$EMBED_PY_STDLIB/idlelib" \
           "$EMBED_PY_STDLIB/tkinter" "$EMBED_PY_STDLIB/turtledemo" \
           "$EMBED_PY_STDLIB/test" "$EMBED_PY_STDLIB"/config-* \
           "$EMBED_PY_STDLIB"/lib-dynload/_tkinter* \
           "$EMBED_PY_STDLIB/site-packages/pip" \
           "$EMBED_PY_STDLIB"/site-packages/pip-*.dist-info
    du -sh "$EMBED_PY_DEST"
fi

ls -la $OUTDIR/cuemol2/lib/

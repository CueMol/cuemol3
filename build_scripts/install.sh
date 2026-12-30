#!/bin/bash
# install.sh: install CueMol3 for the current user, with no root.
#
#   macOS (Apple silicon): the CueMol3 app, and a `tritium_cli` link into it.
#   Linux (x86_64):        the portable tarballs for a compute node: cuetty
#                          (renders finished scenes and movie frames) and
#                          tritium_cli (the console with no window).
#
# This file is attached to every release, and installs the version it is
# told to (CUEMOL_VERSION). People do not fetch it by hand: the entry script
# at https://cuemol.org/install.sh names a released version, downloads this
# file from that release and runs it. To run it yourself:
#
#   CUEMOL_VERSION=v3.0.12.593 bash install.sh
#
# Environment:
#   CUEMOL_VERSION       the version to install, with or without a leading v
#   CUEMOL_BIN_DIR       where the command links go     (default ~/.local/bin)
#   CUEMOL_APP_DIR       macOS: where CueMol3.app goes  (default /Applications
#                        when writable, else ~/Applications)
#   CUEMOL_INSTALL_DIR   Linux: where the versions go   (default
#                        ~/.local/share/cuemol)
#   CUEMOL_COMPONENTS    Linux: which of "cuetty tritium_cli" to install
#                        (default both; each is a download of its own)
#   CUEMOL_INSTALL_FROM  a dmg / tarball already on disk, in place of the
#                        download (no checksum; the builds' own checks use it)
#
# What is downloaded is checked against the <asset>.sha256 of the same
# release. That catches a damaged download, not a replaced one: whoever can
# replace the asset can replace its checksum.
#
# The whole script is one function called on the last line, so that a
# download cut short runs nothing.

set -euo pipefail

REPO_URL=https://github.com/CueMol/cuemol3

say() { printf '%s\n' "$*"; }
die() {
    printf 'install.sh: %s\n' "$*" >&2
    exit 1
}

# curl, https only (a redirect may not leave it).
fetch() {
    curl --proto '=https' --tlsv1.2 -fsSL "$1" -o "$2"
}

sha256_of() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | cut -d' ' -f1
    elif command -v shasum >/dev/null 2>&1; then
        shasum -a 256 "$1" | cut -d' ' -f1
    else
        die "neither sha256sum nor shasum is here, so the download cannot be checked"
    fi
}

# Fetch a release asset into $2 and check it against its .sha256.
download_asset() {
    local name=$1 dest=$2 url
    url="$REPO_URL/releases/download/v$VERSION/$name"
    say "Downloading $name ..."
    if ! fetch "$url" "$dest"; then
        die "release v$VERSION has no $name. Give another version with CUEMOL_VERSION (see $REPO_URL/releases)."
    fi
    fetch "$url.sha256" "$dest.sha256" || die "release v$VERSION has no checksum for $name"
    local want got
    want=$(cut -d' ' -f1 <"$dest.sha256")
    got=$(sha256_of "$dest")
    [ "$want" = "$got" ] || die "$name does not match its checksum (a damaged download?). Try again."
}

# Point $BIN_DIR/<name> at $1. A file there that is not a link is not ours.
link_command() {
    local target=$1 name=$2
    local link="$BIN_DIR/$name"
    mkdir -p "$BIN_DIR"
    if [ -e "$link" ] && [ ! -L "$link" ]; then
        die "$link exists and is not a link; move it away, or set CUEMOL_BIN_DIR"
    fi
    ln -sfn "$target" "$link"
    say "  $link -> $target"
}

path_hint() {
    case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *)
        say ""
        say "$BIN_DIR is not on your PATH. Add it, e.g. in your shell's startup file:"
        say "  export PATH=\"$BIN_DIR:\$PATH\""
        ;;
    esac
}

install_macos() {
    # The hardware, not the shell: under Rosetta `uname -m` says x86_64.
    [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = "1" ] ||
        die "CueMol3 for macOS needs an Apple silicon Mac"

    local app_dir=${CUEMOL_APP_DIR:-}
    if [ -z "$app_dir" ]; then
        if [ -w /Applications ]; then app_dir=/Applications; else app_dir="$HOME/Applications"; fi
    fi
    local app="$app_dir/CueMol3.app"

    # tritium_cli runs in the app's own executable, so this finds a command
    # line session as well as the window.
    if pgrep -f "$app/Contents/MacOS/" >/dev/null 2>&1; then
        die "CueMol3 is running ($app). Quit it and run this again."
    fi

    local dmg=${CUEMOL_INSTALL_FROM:-}
    if [ -z "$dmg" ]; then
        dmg="$TMP/CueMol3.dmg"
        download_asset "CueMol3-$VERSION-macOS-arm64-Installer.dmg" "$dmg"
    fi

    say "Installing $app ..."
    local mnt="$TMP/mnt"
    mkdir -p "$mnt" "$app_dir"
    hdiutil attach -nobrowse -readonly -noautoopen -quiet -mountpoint "$mnt" "$dmg"
    MOUNTED=$mnt
    [ -d "$mnt/CueMol3.app" ] || die "the disk image has no CueMol3.app"
    # Beside the old one, then swapped in: copying over the old app would
    # leave the files a new version dropped, and the bundle's seal with them.
    local fresh="$app_dir/CueMol3.app.new.$$"
    STAGED=$fresh
    ditto "$mnt/CueMol3.app" "$fresh"
    rm -rf "$app"
    mv "$fresh" "$app"
    STAGED=
    hdiutil detach -quiet "$mnt" || true
    MOUNTED=

    link_command "$app/Contents/Resources/cli/tritium_cli" tritium_cli
    say ""
    say "Installed CueMol3 $VERSION. Open it from $app_dir, or run: tritium_cli"
}

# Unpack one portable tarball into $LINUX_ROOT/$VERSION/<component> and link
# its command. $2: a tarball already on disk, or empty to download it.
install_linux_component() {
    local comp=$1 tarball=${2:-}
    local name="$comp-$VERSION-linux-x64"
    if [ -z "$tarball" ]; then
        tarball="$TMP/$name.tar.gz"
        download_asset "$name.tar.gz" "$tarball"
    fi

    local dest="$LINUX_ROOT/$VERSION/$comp"
    say "Installing $comp into $dest ..."
    mkdir -p "$LINUX_ROOT/$VERSION"
    # Unpacked beside the destination and renamed, so that a run cut short
    # never leaves half a version under its final name.
    local fresh="$LINUX_ROOT/$VERSION/.$comp.new.$$"
    STAGED=$fresh
    mkdir "$fresh"
    tar -xzf "$tarball" -C "$fresh" --no-same-owner
    [ -x "$fresh/$name/bin/$comp" ] || die "the archive is not a $comp tarball ($name/bin/$comp is missing)"
    rm -rf "$dest"
    mv "$fresh/$name" "$dest"
    rm -rf "$fresh"
    STAGED=

    link_command "$dest/bin/$comp" "$comp"
}

install_linux() {
    [ "$(uname -m)" = "x86_64" ] || die "the Linux build is for x86_64 (this is $(uname -m))"

    local glibc
    glibc=$(getconf GNU_LIBC_VERSION 2>/dev/null | cut -d' ' -f2 || true)
    [ -n "$glibc" ] || die "this system does not use glibc, which the build needs (2.28 or later)"
    if [ "$(printf '%s\n' 2.28 "$glibc" | sort -V | head -n1)" != "2.28" ]; then
        die "glibc $glibc is too old (2.28 or later is needed, as in RHEL 8)"
    fi

    local flag missing=""
    for flag in avx2 bmi2 fma movbe; do
        grep -qw "$flag" /proc/cpuinfo || missing="$missing $flag"
    done
    [ -z "$missing" ] || die "this CPU lacks$missing (x86-64-v3 is needed)"

    LINUX_ROOT=${CUEMOL_INSTALL_DIR:-$HOME/.local/share/cuemol}
    local comp
    if [ -n "${CUEMOL_INSTALL_FROM:-}" ]; then
        # One file is one component: its name says which.
        comp=$(basename "$CUEMOL_INSTALL_FROM")
        comp=${comp%%-*}
        case "$comp" in
        cuetty | tritium_cli) ;;
        *) die "cannot tell what $(basename "$CUEMOL_INSTALL_FROM") is (cuetty-... or tritium_cli-... is expected)" ;;
        esac
        install_linux_component "$comp" "$CUEMOL_INSTALL_FROM"
        say ""
        say "Installed $comp $VERSION. Run: $comp --help"
    else
        local comps=${CUEMOL_COMPONENTS:-cuetty tritium_cli}
        # All named rightly before anything is downloaded.
        for comp in $comps; do
            case "$comp" in
            cuetty | tritium_cli) ;;
            *) die "CUEMOL_COMPONENTS: no such component: $comp (there are cuetty and tritium_cli)" ;;
            esac
        done
        [ -n "${comps// /}" ] || die "CUEMOL_COMPONENTS names nothing to install"
        for comp in $comps; do
            install_linux_component "$comp" ""
        done
        say ""
        say "Installed CueMol3 $VERSION for Linux ($comps). Each command has --help."
    fi

    local old
    old=$(find "$LINUX_ROOT" -mindepth 1 -maxdepth 1 -type d ! -name "$VERSION" ! -name '.*' 2>/dev/null || true)
    if [ -n "$old" ]; then
        say ""
        say "Older versions are still there; remove them when you no longer need them:"
        printf '%s\n' "$old" | sed 's/^/  rm -rf /'
    fi
}

cleanup() {
    [ -z "${MOUNTED:-}" ] || hdiutil detach -quiet "$MOUNTED" 2>/dev/null || true
    [ -z "${STAGED:-}" ] || rm -rf "$STAGED"
    [ -z "${TMP:-}" ] || rm -rf "$TMP"
}

main() {
    MOUNTED=
    STAGED=
    TMP=

    local from=${CUEMOL_INSTALL_FROM:-}
    case "$from" in
    *://*) die "CUEMOL_INSTALL_FROM is a file on disk, not a URL" ;;
    esac
    [ -z "$from" ] || [ -f "$from" ] || die "no such file: $from"

    VERSION=${CUEMOL_VERSION:-}
    if [ -z "$VERSION" ] && [ -n "$from" ]; then
        # CueMol3-3.0.12.593-macOS-..., cuetty-3.0.12.593-linux-x64.tar.gz, tritium_cli-...
        VERSION=$(basename "$from" | sed -n 's/^[A-Za-z0-9_]*-\([0-9][0-9.]*\)-.*/\1/p')
    fi
    VERSION=${VERSION#v}
    [ -n "$VERSION" ] || die "set CUEMOL_VERSION to the version to install, e.g. CUEMOL_VERSION=v3.0.12.593 (see $REPO_URL/releases)"
    # It goes into a URL and into paths.
    case "$VERSION" in
    *[!0-9.]* | .* | *.) die "not a version: $VERSION" ;;
    esac

    BIN_DIR=${CUEMOL_BIN_DIR:-$HOME/.local/bin}
    TMP=$(mktemp -d)
    trap cleanup EXIT

    case "$(uname -s)" in
    Darwin) install_macos ;;
    Linux) install_linux ;;
    *) die "CueMol3 has no build for $(uname -s) here; see $REPO_URL/releases" ;;
    esac
    path_hint
}

main "$@"

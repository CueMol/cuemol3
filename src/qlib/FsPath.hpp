// -*-Mode: C++;-*-
//
// Conversion between UTF-8 text and std::filesystem::path
//
// LString holds UTF-8 on every platform. On Windows, std::filesystem::path
// converts char strings with the process code page, so a path made directly
// from an LString (or turned back with string()) breaks non-ASCII names.
// Always go through these functions instead.
//
// This header uses <filesystem> (C++17): do not include it from the qlib
// headers the UXP GUI reads (qlib.hpp, Utils.hpp, LString.hpp, ...), as its
// Windows build compiles them without C++17.
//

#ifndef QLIB_FS_PATH_HPP_INCLUDED
#define QLIB_FS_PATH_HPP_INCLUDED

#include <filesystem>

#include "LString.hpp"
#include "qlib.hpp"

namespace qlib {

/// Make a path from UTF-8 text.
QLIB_API std::filesystem::path utf8ToPath(const LString &utf8);

/// The path as UTF-8 text, with the separators as the path holds them.
QLIB_API LString pathToUTF8(const std::filesystem::path &path);

/// The path as UTF-8 text, with '/' as the separator on every platform.
QLIB_API LString pathToGenericUTF8(const std::filesystem::path &path);

/// The path made absolute against the base directory (against the current
/// directory, if the base itself is relative). An absolute path is returned
/// as it is. Nothing is normalized: ".." and the separators stay.
QLIB_API std::filesystem::path absolutePath(const std::filesystem::path &path,
                                            const std::filesystem::path &base);

}  // namespace qlib

#endif

// -*-Mode: C++;-*-
//
// Dynamic (shared) library loading
//
// This header uses <filesystem> (C++17): do not include it from the qlib
// headers the UXP GUI reads (qlib.hpp, ClassRegistry.hpp, LString.hpp, ...),
// as its Windows build compiles them without C++17.
//

#ifndef QLIB_DYN_LIB_HPP_INCLUDED
#define QLIB_DYN_LIB_HPP_INCLUDED

#include <filesystem>

#include "LString.hpp"
#include "qlib.hpp"

namespace qlib {

/// A shared library opened at run time (dlopen / LoadLibraryW).
/// The library is never unloaded: the handle has no close operation, and
/// destroying this object leaves the library mapped.
class DynLib
{
public:
    /// Open the shared library at the path.
    /// Returns false on failure; getError() then tells why.
    bool open(const std::filesystem::path &path);

    bool isOpen() const
    {
        return m_handle != nullptr;
    }

    /// Address of an exported symbol, or nullptr if the library has none.
    void *getSymbol(const char *name) const;

    /// The message of the last failed open().
    const LString &getError() const
    {
        return m_error;
    }

    /// Path of the loaded module (shared library or executable) that holds
    /// the address. Empty if it cannot be determined.
    static std::filesystem::path getModulePath(const void *addr);

    /// The path as UTF-8 text (for log messages).
    static LString toUTF8(const std::filesystem::path &path);

private:
    void *m_handle = nullptr;
    LString m_error;
};

}  // namespace qlib

#endif

// -*-Mode: C++;-*-
//
// Dynamic (shared) library loading
//

#include <common.h>

#include "DynLib.hpp"

#include "LUnicode.hpp"

#ifdef WIN32
#include <windows.h>
#else
#include <dlfcn.h>
#endif

namespace qlib {

#ifdef WIN32

namespace {
LString lastErrorMessage()
{
    const DWORD code = ::GetLastError();
    return LString::format("Windows error %d", int(code));
}
}  // namespace

bool DynLib::open(const std::filesystem::path &path)
{
    // LOAD_WITH_ALTERED_SEARCH_PATH: the DLLs the library itself depends on
    // are searched for in its own directory first (the path must be absolute).
    const std::filesystem::path abspath = std::filesystem::absolute(path);
    HMODULE h = ::LoadLibraryExW(abspath.c_str(), NULL, LOAD_WITH_ALTERED_SEARCH_PATH);
    if (h == NULL) {
        m_error = lastErrorMessage();
        return false;
    }
    m_handle = static_cast<void *>(h);
    m_error = LString();
    return true;
}

void *DynLib::getSymbol(const char *name) const
{
    if (m_handle == nullptr) return nullptr;
    return reinterpret_cast<void *>(
        ::GetProcAddress(static_cast<HMODULE>(m_handle), name));
}

std::filesystem::path DynLib::getModulePath(const void *addr)
{
    HMODULE h = NULL;
    if (!::GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS |
                                  GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                              static_cast<LPCWSTR>(addr), &h)) {
        return std::filesystem::path();
    }
    std::wstring buf(MAX_PATH, L'\0');
    for (;;) {
        const DWORD n = ::GetModuleFileNameW(h, buf.data(), DWORD(buf.size()));
        if (n == 0) return std::filesystem::path();
        if (n < buf.size()) {
            buf.resize(n);
            return std::filesystem::path(buf);
        }
        // The buffer was too small: the result is truncated.
        buf.resize(buf.size() * 2);
    }
}

LString DynLib::toUTF8(const std::filesystem::path &path)
{
    const std::wstring &ws = path.native();
    LString result;
    UCS16toUTF8(ws.c_str(), int(ws.size()), result);
    return result;
}

#else

bool DynLib::open(const std::filesystem::path &path)
{
    // RTLD_GLOBAL: a library opened here may itself load code that resolves
    // its symbols from the global scope instead of linking them (the extension
    // modules of an embedded Python do, against libpython).
    void *h = ::dlopen(path.c_str(), RTLD_NOW | RTLD_GLOBAL);
    if (h == nullptr) {
        const char *msg = ::dlerror();
        m_error = LString(msg != nullptr ? msg : "dlopen failed");
        return false;
    }
    m_handle = h;
    m_error = LString();
    return true;
}

void *DynLib::getSymbol(const char *name) const
{
    if (m_handle == nullptr) return nullptr;
    return ::dlsym(m_handle, name);
}

std::filesystem::path DynLib::getModulePath(const void *addr)
{
    Dl_info info;
    if (::dladdr(addr, &info) == 0 || info.dli_fname == nullptr) {
        return std::filesystem::path();
    }
    return std::filesystem::path(info.dli_fname);
}

LString DynLib::toUTF8(const std::filesystem::path &path)
{
    return LString(path.c_str());
}

#endif

}  // namespace qlib

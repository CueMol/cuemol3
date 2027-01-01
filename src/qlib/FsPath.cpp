// -*-Mode: C++;-*-
//
// Conversion between UTF-8 text and std::filesystem::path
//

#include <common.h>

#include "FsPath.hpp"

#ifdef WIN32
#include <windows.h>

#include <string>
#endif

namespace qlib {

#ifdef WIN32

namespace {
LString wideToUTF8(const std::wstring &ws)
{
    if (ws.empty()) return LString();
    const int nlen = ::WideCharToMultiByte(CP_UTF8, 0, ws.c_str(), int(ws.size()),
                                           NULL, 0, NULL, NULL);
    if (nlen <= 0) return LString();
    std::string buf(nlen, '\0');
    ::WideCharToMultiByte(CP_UTF8, 0, ws.c_str(), int(ws.size()), buf.data(), nlen,
                          NULL, NULL);
    return LString(buf);
}
}  // namespace

std::filesystem::path utf8ToPath(const LString &utf8)
{
    const int len = int(utf8.length());
    if (len == 0) return std::filesystem::path();
    const int nwlen = ::MultiByteToWideChar(CP_UTF8, 0, utf8.c_str(), len, NULL, 0);
    if (nwlen <= 0) return std::filesystem::path();
    std::wstring buf(nwlen, L'\0');
    ::MultiByteToWideChar(CP_UTF8, 0, utf8.c_str(), len, buf.data(), nwlen);
    return std::filesystem::path(buf);
}

LString pathToUTF8(const std::filesystem::path &path)
{
    return wideToUTF8(path.native());
}

LString pathToGenericUTF8(const std::filesystem::path &path)
{
    return wideToUTF8(path.generic_wstring());
}

#else

std::filesystem::path utf8ToPath(const LString &utf8)
{
    return std::filesystem::path(utf8.c_str());
}

LString pathToUTF8(const std::filesystem::path &path)
{
    return LString(path.native());
}

LString pathToGenericUTF8(const std::filesystem::path &path)
{
    return LString(path.generic_string());
}

#endif

std::filesystem::path absolutePath(const std::filesystem::path &path,
                                   const std::filesystem::path &base)
{
    if (path.is_absolute()) return path;
    if (base.is_absolute()) return base / path;
    return std::filesystem::absolute(base) / path;
}

}  // namespace qlib

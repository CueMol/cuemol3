// Helpers shared by the tests that guess a file format from its content.

#ifndef IMPORTERS_SNIFF_TEST_SUPPORT_HPP_INCLUDED
#define IMPORTERS_SNIFF_TEST_SUPPORT_HPP_INCLUDED

#include <gtest/gtest.h>

#include <qlib/LString.hpp>

#include <filesystem>
#include <fstream>
#include <string>
#include <system_error>

namespace sniff_test {

/// A file in the gtest temp directory holding `bytes`, removed when the
/// object goes out of scope.
class TempFile
{
public:
    TempFile(const std::string &suffix, const std::string &bytes)
    {
        static int s_counter = 0;
        m_path = (std::filesystem::path(::testing::TempDir()) /
                  ("sniff_test_" + std::to_string(++s_counter) + suffix))
                     .string();
        std::ofstream out(m_path, std::ios::binary);
        out.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
    }

    ~TempFile()
    {
        std::error_code ec;
        std::filesystem::remove(m_path, ec);
    }

    TempFile(const TempFile &) = delete;
    TempFile &operator=(const TempFile &) = delete;

    qlib::LString path() const
    {
        return qlib::LString(m_path.c_str());
    }

private:
    std::string m_path;
};

/// Head of a coordinate mmCIF: an `_atom_site.` loop.
inline const char *const kCoordCif =
    "data_test\n"
    "loop_\n"
    "_atom_site.group_PDB\n"
    "_atom_site.id\n"
    "_atom_site.type_symbol\n"
    "_atom_site.label_atom_id\n"
    "ATOM 1 N N\n";

/// Head of a structure-factor mmCIF: a `_refln.` loop.
inline const char *const kSfCif =
    "data_test\n"
    "loop_\n"
    "_refln.index_h\n"
    "_refln.index_k\n"
    "_refln.index_l\n"
    "_refln.F_meas_au\n"
    "1 0 0 12.34\n";

/// A CIF whose `tail` starts at least `padBytes` into the file. The padding
/// is comment lines of about 100 bytes, which the CIF sniffers skip.
inline std::string paddedCif(size_t padBytes, const std::string &tail)
{
    std::string out("data_test\n");
    const std::string line =
        "# padding comment line, skipped by the sniffers and long enough to "
        "reach a byte offset in few lines\n";
    while (out.size() < padBytes) out += line;
    out += tail;
    return out;
}

}  // namespace sniff_test

#endif

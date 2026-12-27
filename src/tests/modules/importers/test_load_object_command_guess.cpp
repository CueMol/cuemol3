// LoadObjectCommand::guessFileFormat: which reader a path resolves to, by
// extension first (the default) or by content first.

#include <gtest/gtest.h>
#include <common.h>

#include "sniff_test_support.hpp"

#include "qsys/InOutHandler.hpp"
#include "qsys/command/LoadObjectCommand.hpp"

#include <qlib/LString.hpp>

#include <string>

using qlib::LString;
using qsys::InOutHandler;
using qsys::LoadObjectCommand;
using sniff_test::kCoordCif;
using sniff_test::kSfCif;
using sniff_test::TempFile;

namespace {

/// Coordinate CIF whose `_atom_site.` loop starts `padBytes` into the file.
std::string paddedCoordCif(size_t padBytes)
{
    return sniff_test::paddedCif(padBytes, "loop_\n_atom_site.group_PDB\nATOM 1 N\n");
}

/// Format guessed for a file with the given suffix and content.
std::string guess(const char *suffix, const std::string &content, bool bContentFirst,
                  qlib::quint64 maxSniffBytes = 0)
{
    TempFile file(suffix, content);
    LoadObjectCommand cmd;
    cmd.m_filePath = file.path();
    const LString fmt =
        cmd.guessFileFormat(InOutHandler::IOH_CAT_OBJREADER, bContentFirst, maxSniffBytes);
    return std::string(fmt.c_str());
}

}  // namespace

// ---- extension first ----

// "*.cif" belongs to two readers; the content decides between them.
TEST(LoadObjectCommandGuessTest, ExtFirstSharedExtensionIsResolvedByContent)
{
    EXPECT_EQ(guess(".cif", kCoordCif, /*bContentFirst=*/false), "mmcif");
    EXPECT_EQ(guess(".cif", kSfCif, /*bContentFirst=*/false), "mmcifmap");
}

// An extension only one reader claims picks that reader without looking at
// the content: structure factors named "*.pdb" still resolve to the PDB
// reader.
TEST(LoadObjectCommandGuessTest, ExtFirstUniqueExtensionPicksItsReaderWhateverTheContent)
{
    EXPECT_EQ(guess(".pdb", kSfCif, /*bContentFirst=*/false), "pdb");
}

// An extension no reader claims gives no format, even for content a reader
// would recognise.
TEST(LoadObjectCommandGuessTest, ExtFirstUnknownExtensionReturnsEmpty)
{
    EXPECT_EQ(guess(".no_such_extension_anywhere", kCoordCif, /*bContentFirst=*/false), "");
}

// ---- content first ----

// The extension is ignored: the same "*.pdb" file of structure factors
// resolves to the reader of its content.
TEST(LoadObjectCommandGuessTest, ContentFirstIgnoresExtensionUsesContent)
{
    EXPECT_EQ(guess(".pdb", kSfCif, /*bContentFirst=*/true), "mmcifmap");
}

// Content no reader recognises gives no format.
TEST(LoadObjectCommandGuessTest, ContentFirstUnknownContentReturnsEmpty)
{
    EXPECT_EQ(guess(".whatever", "just some random text\n", /*bContentFirst=*/true), "");
}

// ---- the sniff byte ceiling ----

// The ceiling given to guessFileFormat reaches the content search: with the
// marker 8 KB into the file, a 1 KiB ceiling hides it and no ceiling (0)
// finds it.
TEST(LoadObjectCommandMaxSniffBytesContentFirst, CeilingIsPassedToTheContentSearch)
{
    const std::string cif = paddedCoordCif(8 * 1024);
    EXPECT_EQ(guess(".cif", cif, /*bContentFirst=*/true, 1024), "");
    EXPECT_EQ(guess(".cif", cif, /*bContentFirst=*/true, 0), "mmcif");
}

// With a ceiling in ext-first mode, the sniffer never sees past it (a
// ceiling below the 64 KiB initial budget is a single round). For an
// ambiguous .cif where the verdict lies past the ceiling, sniff
// disambiguation fails and guessFileFormat falls back to the first
// ext-matched candidate. The candidate list is collected in m_rdrinfotab
// iteration order (sorted by ABI name), which differs between the Itanium
// and the MSVC ABI, so either CIF reader is a valid answer.
TEST(LoadObjectCommandMaxSniffBytesExtFirst, CapLimitsSniffDisambiguation)
{
    TempFile file(".cif", paddedCoordCif(8 * 1024));
    LoadObjectCommand cmd;
    cmd.m_filePath = file.path();
    cmd.m_nMaxSniffBytes = 1024;
    LString fmt = cmd.guessFileFormat(InOutHandler::IOH_CAT_OBJREADER,
                                      /*bContentFirst=*/false,
                                      cmd.m_nMaxSniffBytes);
    const std::string got(fmt.c_str());
    EXPECT_TRUE(got == "mmcif" || got == "mmcifmap")
        << "Fallback returned '" << got
        << "', expected one of the registered CIF readers";
}

// The same fallback when the ceiling stops a search that had already grown
// past its first round (64 KiB, then the clamped 128 KiB, marker at 300 KB).
TEST(LoadObjectCommandMaxSniffBytesExtFirst, CeilingBelowMarkerFallsBackToFirstCandidate)
{
    TempFile file(".cif", paddedCoordCif(300 * 1024));
    LoadObjectCommand cmd;
    cmd.m_filePath = file.path();
    cmd.m_nMaxSniffBytes = 128 * 1024;
    LString fmt = cmd.guessFileFormat(InOutHandler::IOH_CAT_OBJREADER,
                                      /*bContentFirst=*/false,
                                      cmd.m_nMaxSniffBytes);
    const std::string got(fmt.c_str());
    EXPECT_TRUE(got == "mmcif" || got == "mmcifmap")
        << "Fallback returned '" << got
        << "', expected one of the registered CIF readers";
}

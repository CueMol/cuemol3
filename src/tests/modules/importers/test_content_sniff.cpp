// Content sniffing (ObjReader::canHandleContent) of every reader that
// implements it, as one table of reader x payload -> verdict, and the
// reader search of StreamManager over the real readers.
//
// The verdicts: YES claims the file, NO positively recognises a competing
// format (final), UNKNOWN is "no opinion" and stays retryable with more
// bytes. The byte budget loop itself is tested in
// qsys/test_stream_manager_sniff_escalation.cpp.

#include <gtest/gtest.h>
#include <common.h>

#include "sniff_test_support.hpp"

#include "importers/MOL2MolReader.hpp"
#include "importers/MmcifMolReader.hpp"
#include "importers/SDFMolReader.hpp"
#include "mdtools/AmberNetCDFReader.hpp"
#include "mdtools/AmberPrmtopReader.hpp"
#include "mdtools/GROFileReader.hpp"
#include "mdtools/NamdCoorTrajReader.hpp"
#include "mdtools/TrrTrajReader.hpp"
#include "mdtools/XtcTrajReader.hpp"
#include "molstr/PDBFileReader.hpp"
#include "qsys/InOutHandler.hpp"
#include "qsys/ObjReader.hpp"
#include "qsys/StreamManager.hpp"
#include "surface/MSMSFileReader.hpp"
#include "surface/OpenDXPotReader.hpp"
#include "xtal/BrixMapReader.hpp"
#include "xtal/CCP4MapReader.hpp"
#include "xtal/MTZ2MapReader.hpp"
#include "xtal/MmcifMapReader.hpp"
#include "xtal/XplorMapReader.hpp"

#include <qlib/LString.hpp>
#include <qlib/LTypes.hpp>
#include <qlib/LimitedInStream.hpp>
#include <qlib/StringStream.hpp>

#include <cstring>
#include <limits>
#include <string>
#include <vector>

using qlib::LimitedInStream;
using qlib::LString;
using qlib::StrInStream;
using qsys::InOutHandler;
using qsys::ObjReader;
using qsys::StreamManager;
using sniff_test::kCoordCif;
using sniff_test::kSfCif;
using sniff_test::paddedCif;
using sniff_test::TempFile;

namespace {

const int kYes = ObjReader::CONTENT_YES;
const int kNo = ObjReader::CONTENT_NO;
const int kUnknown = ObjReader::CONTENT_UNKNOWN;

/// Verdict of a fresh reader of type R on `payload`.
template <class R>
int sniff(const std::string &payload)
{
    R reader;
    StrInStream ins(payload.data(), static_cast<int>(payload.size()));
    return reader.canHandleContent(ins);
}

// ---- payloads ----

const char *const kPdbText =
    "HEADER    PROTEIN                                   01-JAN-00   1ABC              \n"
    "TITLE     My protein\n"
    "REMARK    blah blah blah\n"
    "ATOM      1  N   ALA A   1       0.000   0.000   0.000  1.00  0.00           N\n";

// Both categories in one file; `_atom_site.` comes first.
const char *const kMixedCif =
    "data_test\n"
    "loop_\n"
    "_atom_site.group_PDB\n"
    "ATOM 1 N N\n"
    "loop_\n"
    "_refln.index_h\n"
    "0 0 0 1.0\n";

// The category names appear in comment lines only.
const char *const kCommentOnlyCif =
    "data_test\n"
    "# _atom_site.label_atom_id appears only in a comment here\n"
    "# _refln.index_h likewise\n"
    "loop_\n"
    "_something_else.foo\n";

// Shape of a current PDB entry: the coordinate loop sits hundreds of KB
// into the file, but the header names coordinate-model categories.
const char *const kCoordCifHeaderOnly =
    "data_5IRE\n"
    "_entry.id   5IRE\n"
    "loop_\n"
    "_entity.id\n"
    "_entity.type\n"
    "1 polymer\n"
    "loop_\n"
    "_entity_poly.entity_id\n"
    "1 polypeptide(L)\n";

// Structure-factor CIF with the header a deposited file has before its
// `_refln.` loop: none of these categories is a coordinate-model one.
const char *const kSfCifWithHeader =
    "data_r5iresf\n"
    "_cell.length_a   798.72\n"
    "_symmetry.space_group_name_H-M   'P 1'\n"
    "_diffrn_radiation_wavelength.id   1\n"
    "loop_\n"
    "_refln.index_h\n"
    "0 0 0 1.0\n";

/// `tail` behind 5000 short comment lines (about 30 KB).
std::string manyLinesCif(const std::string &tail)
{
    std::string out("data_test\n");
    for (int i = 0; i < 5000; ++i) out += "# pad\n";
    return out + tail;
}

const char *const kWaterGro =
    "water\n"
    "    3\n"
    "    1SOL     OW    1   1.000   2.000   3.000\n"
    "    1SOL    HW1    2   1.100   2.000   3.000\n"
    "    1SOL    HW2    3   1.000   2.100   3.000\n"
    "   2.00000   2.00000   2.00000\n";

/// CCP4/MRC header: 52 zeroed int32 words, then "MAP " at byte 208.
std::string ccp4Header(bool withMarker)
{
    std::string buf(216, '\0');
    if (withMarker) buf.replace(208, 4, "MAP ");
    return buf;
}

const char *const kXplorMap =
    "\n"
    "       2\n"
    " REMARKS test xplor map\n"
    " REMARKS more\n"
    "       1       1       1       1       1       1       1       1       1\n"
    "ZYX\n";

/// X-PLOR map as CNS writes it: 18 title lines padded to about 256
/// characters, which puts the ZYX line near byte 4900.
std::string xplorMapWithLongRemarks()
{
    std::string payload = "\n       18      !NTITLE\n";
    const std::string pad(255, ' ');
    for (int i = 0; i < 18; ++i) payload += " REMARKS line " + std::to_string(i) + pad + "\n";
    payload +=
        "     180       0     180     180       0     180     162       0     162\n"
        " 0.85336E+02 0.85336E+02 0.75650E+02 0.90000E+02 0.90000E+02 0.12000E+03\n"
        "ZYX\n";
    return payload;
}

/// NAMD coor head: int32 natoms and the first atom's three float64
/// coordinates, in the host byte order or (`swap`) the other one.
std::string namdCoorHead(qint32 natoms, qfloat64 x, qfloat64 y, qfloat64 z, bool swap = false)
{
    if (swap) {
        qlib::LByteSwapper<qint32>::swap(natoms);
        qlib::LByteSwapper<qfloat64>::swap(x);
        qlib::LByteSwapper<qfloat64>::swap(y);
        qlib::LByteSwapper<qfloat64>::swap(z);
    }
    std::string buf(4 + 3 * 8, '\0');
    std::memcpy(&buf[0], &natoms, 4);
    std::memcpy(&buf[4], &x, 8);
    std::memcpy(&buf[12], &y, 8);
    std::memcpy(&buf[20], &z, 8);
    return buf;
}

/// First words of a CCP4/MRC map (NC, NR, NS, MODE, NCSTART, ...) in the
/// host byte order: 240^3 grid, mode 2.
std::string ccp4HeadWords()
{
    const qint32 words[7] = {240, 240, 240, 2, 0, 0, 0};
    return std::string(reinterpret_cast<const char *>(words), sizeof(words));
}

/// A big-endian int32 followed by zero bytes.
std::string bigEndianMagic(quint32 v)
{
    std::string buf(16, '\0');
    for (int i = 0; i < 4; ++i) buf[i] = static_cast<char>((v >> (8 * (3 - i))) & 0xff);
    return buf;
}

std::string sdfHead(const char *version)
{
    return std::string("test\n"
                       "  -OEChem-                  \n"
                       "comment\n"
                       "  3  2  0     0  0  0  0  0  0999 ") +
           version + "\n";
}

struct SniffRow
{
    const char *reader;
    int (*sniff)(const std::string &);
    const char *rule;
    std::string payload;
    int verdict;
};

std::vector<SniffRow> sniffTable()
{
    using importers::MmcifMolReader;
    using importers::MOL2MolReader;
    using importers::SDFMolReader;
    using mdtools::AmberNetCDFReader;
    using mdtools::AmberPrmtopReader;
    using mdtools::GROFileReader;
    using mdtools::NamdCoorTrajReader;
    using mdtools::TrrTrajReader;
    using mdtools::XtcTrajReader;
    using molstr::PDBFileReader;
    using surface::MSMSFileReader;
    using surface::OpenDXPotReader;
    using xtal::BrixMapReader;
    using xtal::CCP4MapReader;
    using xtal::MmcifMapReader;
    using xtal::MTZ2MapReader;
    using xtal::XplorMapReader;

    const qfloat64 nan = std::numeric_limits<qfloat64>::quiet_NaN();
    const std::string atomSiteTail = "loop_\n_atom_site.group_PDB\nATOM 1 N N\n";
    const std::string reflnTail = "loop_\n_refln.index_h\n0 0 0 1.0\n";

#define ROW(R, rule, payload, verdict) {#R, &sniff<R>, rule, payload, verdict}
    return {
        // mmCIF coordinates and mmCIF structure factors share "*.cif": each
        // reader claims its own category and rejects the other's, whichever
        // comes first in the file.
        ROW(MmcifMolReader, "_atom_site. loop", kCoordCif, kYes),
        ROW(MmcifMolReader, "_refln. loop", kSfCif, kNo),
        ROW(MmcifMolReader, "first category wins in a mixed file", kMixedCif, kYes),
        ROW(MmcifMolReader, "coordinate-model header categories", kCoordCifHeaderOnly, kYes),
        ROW(MmcifMolReader, "structure-factor header categories", kSfCifWithHeader, kNo),
        ROW(MmcifMolReader, "category names in comments", kCommentOnlyCif, kUnknown),
        ROW(MmcifMolReader, "no line budget", manyLinesCif(atomSiteTail), kYes),
        ROW(MmcifMapReader, "_refln. loop", kSfCif, kYes),
        ROW(MmcifMapReader, "_atom_site. loop", kCoordCif, kNo),
        ROW(MmcifMapReader, "first category wins in a mixed file", kMixedCif, kNo),
        ROW(MmcifMapReader, "coordinate-model header categories", kCoordCifHeaderOnly, kNo),
        ROW(MmcifMapReader, "structure-factor header categories", kSfCifWithHeader, kYes),
        ROW(MmcifMapReader, "category names in comments", kCommentOnlyCif, kUnknown),
        ROW(MmcifMapReader, "no line budget", manyLinesCif(reflnTail), kYes),

        // PDB: a 6-character record name at column 0. "ATOM  " needs both
        // trailing spaces, which an mmCIF atom row ("ATOM 1 ...") lacks.
        ROW(PDBFileReader, "record name on the first line", kPdbText, kYes),
        ROW(PDBFileReader, "fixed-width ATOM record",
            "ATOM      1  N   ALA A   1       0.000   0.000   0.000  1.00  0.00           N\n", kYes),
        ROW(PDBFileReader, "data_ block marker", kCoordCif, kNo),
        ROW(PDBFileReader, "mmCIF atom row without a data_ line", "ATOM 1 N N . ALA A 1 1 ? .\n",
            kUnknown),
        ROW(PDBFileReader, "binary", ccp4Header(true), kUnknown),

        // GRO: title, atom count, then a fixed-column atom line. Every
        // failure is UNKNOWN, never NO: a byte cap may have cut the input.
        ROW(GROFileReader, "title, count and atom line", kWaterGro, kYes),
        ROW(GROFileReader, "no atom line", "title\n    3\n", kUnknown),
        ROW(GROFileReader, "count is not an integer",
            "title\nnot_a_number\n    1SOL     OW    1   1.000   2.000   3.000\n", kUnknown),
        ROW(GROFileReader, "zero atoms", "title\n    0\n", kUnknown),
        ROW(GROFileReader, "atom line shorter than the position columns",
            "title\n    1\n    1SOL     OW    1 1.0 2.0 3.0\n", kUnknown),
        ROW(GROFileReader, "positions are not numbers",
            "title\n    1\n    1SOL     OW    1     bad      x      yz\n", kUnknown),

        // NAMD coor has no magic: the atom count and the first coordinates
        // must look plausible in one of the two byte orders.
        ROW(NamdCoorTrajReader, "host byte order", namdCoorHead(100, 1.0, -2.0, 3.0), kYes),
        ROW(NamdCoorTrajReader, "other byte order", namdCoorHead(100, 1.0, -2.0, 3.0, true), kYes),
        ROW(NamdCoorTrajReader, "shorter than the 28-byte head", std::string(16, '\0'), kUnknown),
        ROW(NamdCoorTrajReader, "zero atoms", namdCoorHead(0, 0.0, 0.0, 0.0), kUnknown),
        ROW(NamdCoorTrajReader, "coordinate out of range", namdCoorHead(100, 1.0e20, 0.0, 0.0),
            kUnknown),
        ROW(NamdCoorTrajReader, "NaN coordinate", namdCoorHead(100, nan, 0.0, 0.0), kUnknown),
        // natoms = 240 and coordinates made of small int32 pairs, i.e.
        // subnormal doubles, which are not coordinates
        ROW(NamdCoorTrajReader, "CCP4 header words", ccp4HeadWords(), kUnknown),
        ROW(NamdCoorTrajReader, "PDB text", kPdbText, kUnknown),

        // X-PLOR map: a line starting with ZYX, however far into the file.
        ROW(XplorMapReader, "ZYX line", kXplorMap, kYes),
        ROW(XplorMapReader, "ZYX line with leading whitespace",
            "\n       2\n REMARKS test\n REMARKS more\n   ZYX\n", kYes),
        ROW(XplorMapReader, "ZYX line beyond 4 KB of title lines", xplorMapWithLongRemarks(), kYes),
        ROW(XplorMapReader, "text without a ZYX line", kCoordCif, kUnknown),

        // CCP4/MRC map: "MAP " at byte 208.
        ROW(CCP4MapReader, "MAP marker", ccp4Header(true), kYes),
        ROW(CCP4MapReader, "no marker at byte 208", ccp4Header(false), kUnknown),
        ROW(CCP4MapReader, "shorter than 212 bytes", std::string(100, '\0'), kUnknown),

        // AMBER prmtop (7 and later): %VERSION or %FLAG in the head. The
        // older label-less format is left to read(), which rejects it.
        ROW(AmberPrmtopReader, "%VERSION line",
            "%VERSION  VERSION_STAMP = V0001.000  DATE = 06/22/12  12:00:00\n%FLAG TITLE\n", kYes),
        ROW(AmberPrmtopReader, "%FLAG without %VERSION", "%FLAG POINTERS\n%FORMAT(10I8)\n", kYes),
        ROW(AmberPrmtopReader, "label-less old format",
            "test\n    3    1    2    0    0    0    0    0    0    0\n", kUnknown),
        ROW(AmberPrmtopReader, "NUL bytes", std::string(64, '\0'), kNo),
        ROW(AmberPrmtopReader, "empty", std::string(), kUnknown),

        // MOL/SDF: the version field of the counts line (line 4). V3000 is
        // NO because read() refuses it.
        ROW(SDFMolReader, "V2000 counts line", sdfHead("V2000"), kYes),
        ROW(SDFMolReader, "V3000 counts line", sdfHead("V3000"), kNo),
        ROW(SDFMolReader, "fewer than four lines", "test\n  -OEChem-\n", kUnknown),
        ROW(SDFMolReader, "fourth line without a version field", kPdbText, kUnknown),

        // BRIX: ":-)" as the first token. The DSN6 variant has no magic and
        // is not sniffed.
        ROW(BrixMapReader, "smiley", ":-) origin 0 0 0 extent 10 10 10 grid 100 100 100\n", kYes),
        ROW(BrixMapReader, "smiley after delimiters", "   :-) origin 0 0 0\n", kYes),
        ROW(BrixMapReader, "other text", kPdbText, kUnknown),

        // MOL2: a "@<TRIPOS>MOLECULE" line, which lines may precede.
        ROW(MOL2MolReader, "section marker after comment lines",
            "# generated by mol2 writer\n# version 1\n@<TRIPOS>MOLECULE\nligand\n", kYes),
        ROW(MOL2MolReader, "no section marker", kPdbText, kUnknown),

        // MSMS: "# MSMS" within the leading comment block.
        ROW(MSMSFileReader, "MSMS comment",
            "# MSMS solvent excluded surface vertices ... radius = 1.500\n"
            "#faces  #sphere density probe_r\n  1234  1.4 1.4\n",
            kYes),
        ROW(MSMSFileReader, "comment block of another tool",
            "# generated by other tool\n# version 1.0\n  1234  1.4 1.4\n", kUnknown),

        // MTZ: the 4 bytes "MTZ " (with the space) at offset 0.
        ROW(MTZ2MapReader, "magic", std::string("MTZ ") + std::string(60, '\0'), kYes),
        ROW(MTZ2MapReader, "magic without the space", std::string("MTZX") + std::string(60, '\0'),
            kUnknown),
        ROW(MTZ2MapReader, "shorter than the magic", "MT", kUnknown),

        // OpenDX (APBS): the gridpositions line after the comments.
        ROW(OpenDXPotReader, "gridpositions line",
            "# Data from APBS\n#\nobject 1 class gridpositions counts 65 65 65\n"
            "origin -16.000 -16.000 -16.000\n",
            kYes),
        ROW(OpenDXPotReader, "no gridpositions line", kPdbText, kUnknown),

        // GROMACS XTC / TRR: a big-endian int32 magic.
        ROW(XtcTrajReader, "magic 1995", bigEndianMagic(1995), kYes),
        ROW(XtcTrajReader, "magic 2023 (large systems)", bigEndianMagic(2023), kYes),
        ROW(XtcTrajReader, "TRR magic", bigEndianMagic(1993), kUnknown),
        ROW(TrrTrajReader, "magic 1993", bigEndianMagic(1993), kYes),
        ROW(TrrTrajReader, "XTC magic", bigEndianMagic(1995), kUnknown),

        // AMBER NetCDF: "CDF" and a version byte of the classic format.
        ROW(AmberNetCDFReader, "CDF-1", std::string("CDF\x01", 4) + std::string(12, '\0'), kYes),
        ROW(AmberNetCDFReader, "CDF-2", std::string("CDF\x02", 4) + std::string(12, '\0'), kYes),
        ROW(AmberNetCDFReader, "unknown version byte",
            std::string("CDF\x03", 4) + std::string(12, '\0'), kUnknown),
        ROW(AmberNetCDFReader, "shorter than the magic", "CD", kUnknown),
    };
#undef ROW
}

}  // namespace

TEST(ContentSniffTest, EachReaderJudgesThePayloadByItsFormatRule)
{
    for (const SniffRow &row : sniffTable()) {
        SCOPED_TRACE(std::string(row.reader) + ": " + row.rule);
        EXPECT_EQ(row.sniff(row.payload), row.verdict);
    }
}

// A byte cap that ends the input before a verdict must leave UNKNOWN (NO
// would be final) and the stream must report that the cap, not the file,
// ended the scan: the search uses that flag to retry with a larger budget.
TEST(ContentSniffTest, InputCutByAByteCapStaysUnknownAndFlagsTheLimit)
{
    {
        // "water\n" + "    3\n" is 12 bytes; 30 ends inside the first atom
        // line, which then fails the fixed-column check
        const std::string gro(kWaterGro);
        StrInStream raw(gro.data(), static_cast<int>(gro.size()));
        LimitedInStream capped(raw, 30);
        mdtools::GROFileReader reader;
        EXPECT_EQ(reader.canHandleContent(capped), kUnknown);
        EXPECT_TRUE(capped.isLimitHit());
    }
    {
        // a line scan stopped 1 KB into the title lines, before the ZYX line
        const std::string map = xplorMapWithLongRemarks();
        ASSERT_GT(map.size(), 4500u);
        StrInStream raw(map.data(), static_cast<int>(map.size()));
        LimitedInStream capped(raw, 1024);
        xtal::XplorMapReader reader;
        EXPECT_EQ(reader.canHandleContent(capped), kUnknown);
        EXPECT_TRUE(capped.isLimitHit());
    }
}

// ---- StreamManager over the registered readers ----

// Two pairs of readers share an extension ("*.cif", "*.map"): the content
// alone picks the reader.
TEST(ContentSniffSearchTest, SharedExtensionResolvesToTheReaderOfTheContent)
{
    const struct
    {
        const char *suffix;
        std::string payload;
        const char *candidates;
        const char *expected;
    } cases[] = {
        {".cif", kCoordCif, "", "mmcif"},
        {".cif", kSfCif, "", "mmcifmap"},
        {".map", ccp4Header(true), "ccp4map,xplormap", "ccp4map"},
        {".map", kXplorMap, "ccp4map,xplormap", "xplormap"},
    };
    for (const auto &c : cases) {
        SCOPED_TRACE(c.expected);
        TempFile file(c.suffix, c.payload);
        const LString hit = StreamManager::getInstance()->searchReaderByContent(
            file.path(), LString(c.candidates), InOutHandler::IOH_CAT_OBJREADER);
        EXPECT_STREQ(hit.c_str(), c.expected);
    }
}

// The list of all matches: the structure-factor reader meets `_atom_site.`
// first and says NO, so a file with both categories is a coordinate file
// only.
TEST(ContentSniffSearchTest, AllMatchesOfAMixedCifAreTheCoordinateReaderOnly)
{
    TempFile file(".cif", kMixedCif);
    const LString csv = StreamManager::getInstance()->searchReadersByContent(
        file.path(), LString(), InOutHandler::IOH_CAT_OBJREADER);
    EXPECT_STREQ(csv.c_str(), "mmcif");
}

// A deposited mmCIF can carry hundreds of KB of metadata before the first
// verdict-forming category. Both CIF readers scan on as the search grows
// their budget: the marker at 300 KB is past the first 64 KiB round and
// under the 1 MiB ceiling.
TEST(ContentSniffSearchTest, CifMarkerFarIntoTheFileIsFoundUnderTheCeiling)
{
    const qlib::quint64 ceiling = 1 << 20;
    const struct
    {
        const char *tail;
        const char *expected;
    } cases[] = {
        {"loop_\n_atom_site.group_PDB\nATOM 1 N N\n", "mmcif"},
        {"loop_\n_refln.index_h\n0 0 0 1.0\n", "mmcifmap"},
    };
    for (const auto &c : cases) {
        SCOPED_TRACE(c.expected);
        TempFile file(".cif", paddedCif(300 * 1024, c.tail));
        const LString hit = StreamManager::getInstance()->searchReaderByContent(
            file.path(), LString(), InOutHandler::IOH_CAT_OBJREADER,
            /*supportCompression=*/false, ceiling);
        EXPECT_STREQ(hit.c_str(), c.expected);
    }
}

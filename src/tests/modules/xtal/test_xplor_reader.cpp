// -*-Mode: C++;-*-
//
// Reading an X-PLOR / CNS text map: the grid, the start indices and the
// cell from the header, and the samples in their places (the column
// index runs fastest). Until now only the content sniff of this reader
// was tested.
//

#include <gtest/gtest.h>
#include <common.h>
#include <qlib/StringStream.hpp>
#include <qsys/Object.hpp>
#include <cstdio>
#include <string>
#include "xtal/DensityMap.hpp"
#include "xtal/XplorMapReader.hpp"

using xtal::DensityMap;
using xtal::XplorMapReader;

namespace {

double sampleAt(int i, int j, int k) { return 0.25 * i + 2.0 * j - 7.5 * k; }

/// A map of 2 columns x 3 rows x 2 sections cut out of an 8 x 12 x 16 grid,
/// starting at (0, -1, 3), six values to a line as the format has them.
std::string makeXplorMap()
{
    std::string out =
        "\n"
        "       2 !NTITLE\n"
        " REMARKS FILENAME=\"test.map\"\n"
        " REMARKS a tiny map for the reader test\n"
        "       8       0       1      12      -1       1      16       3       4\n"
        " 0.20000E+02 0.30000E+02 0.40000E+02 0.90000E+02 0.10050E+03 0.90000E+02\n"
        "ZYX\n";
    char buf[32];
    for (int k = 0; k < 2; ++k) {
        std::snprintf(buf, sizeof(buf), "%8d\n", k);
        out += buf;
        for (int j = 0; j < 3; ++j) {
            for (int i = 0; i < 2; ++i) {
                std::snprintf(buf, sizeof(buf), "%12.5E", sampleAt(i, j, k));
                out += buf;
            }
        }
        out += "\n";
    }
    out += "   -9999\n"
           "  0.0000E+00  0.1000E+01\n";
    return out;
}

}  // namespace

TEST(XplorMapReader, ReadsTheHeaderAndPutsEachSampleInItsPlace)
{
    const std::string text = makeXplorMap();
    XplorMapReader reader;
    qlib::StrInStream ins(text.data(), static_cast<int>(text.size()));
    qlib::LScrSp<DensityMap> pMap(reader.load(ins));
    ASSERT_FALSE(pMap.isnull());

    EXPECT_EQ(pMap->getColNo(), 2);
    EXPECT_EQ(pMap->getRowNo(), 3);
    EXPECT_EQ(pMap->getSecNo(), 2);
    EXPECT_EQ(pMap->getStartCol(), 0);
    EXPECT_EQ(pMap->getStartRow(), -1);
    EXPECT_EQ(pMap->getStartSec(), 3);
    EXPECT_EQ(pMap->getColInterval(), 8);
    EXPECT_EQ(pMap->getRowInterval(), 12);
    EXPECT_EQ(pMap->getSecInterval(), 16);

    EXPECT_NEAR(pMap->getXtalInfo().a(), 20.0, 1e-9);
    EXPECT_NEAR(pMap->getXtalInfo().c(), 40.0, 1e-9);
    EXPECT_NEAR(pMap->getXtalInfo().beta(), 100.5, 1e-9);

    // The map is read back through its 8-bit form, one step of which is
    // (max - min) / 255 = 0.046 here; neighbouring samples differ by 0.25
    // or more, so a sample in the wrong place cannot pass.
    for (int k = 0; k < 2; ++k)
        for (int j = 0; j < 3; ++j)
            for (int i = 0; i < 2; ++i)
                EXPECT_NEAR(pMap->atFloat(i, j, k), sampleAt(i, j, k), 0.05)
                    << i << "," << j << "," << k;
}

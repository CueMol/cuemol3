// -*-Mode: C++;-*-
//
// Header validation of the CCP4/MRC and MTZ readers: corrupt size / axis /
// length words must raise a FileFormatException instead of indexing
// arrays with them.
//

#include <gtest/gtest.h>
#include <common.h>
#include <qlib/LExceptions.hpp>
#include <qlib/StringStream.hpp>
#include <cstdint>
#include <string>
#include "xtal/CCP4MapReader.hpp"
#include "xtal/MTZ2MapReader.hpp"
#include "xtal/DensityMap.hpp"
#include "xtal_test_util.hpp"

using qlib::StrInStream;
using xtal::CCP4MapReader;
using xtal::DensityMap;
using xtal::MTZ2MapReader;

namespace {

/// Minimal MRC image with the given map size and axis order words
std::string makeMrc(int nc, int nr, int ns, int mapc, int mapr, int maps)
{
    xtaltest::MrcSpec sp;
    sp.nc = nc;
    sp.nr = nr;
    sp.ns = ns;
    sp.axis[0] = mapc;
    sp.axis[1] = mapr;
    sp.axis[2] = maps;
    return xtaltest::makeMrc(sp);
}

bool readMrc(const std::string &image)
{
    qsys::ObjectPtr pObj(MB_NEW DensityMap());
    CCP4MapReader reader;
    reader.attach(pObj);
    StrInStream ins(image.data(), static_cast<int>(image.size()));
    const bool bOK = reader.read(ins);
    reader.detach();
    return bOK;
}

/// 80-character MTZ footer record.
std::string mtzRecord(const std::string &s)
{
    std::string r = s;
    r.resize(80, ' ');
    return r;
}

/// Minimal MTZ image: 80-byte header whose header-location word is nhdrst,
/// the reflection body that word implies, then the footer records.
std::string makeMtz(uint32_t nhdrst, const std::string &footer)
{
    std::string buf = "MTZ ";
    buf.append(reinterpret_cast<const char *>(&nhdrst), 4);
    unsigned char mtstring[4] = {0x41, 0x41, 0, 0};  // native int/float
    buf.append(reinterpret_cast<const char *>(mtstring), 4);
    buf.resize(80, '\0');
    if (nhdrst >= 21)
        buf.resize((nhdrst - 1) * 4, '\0');
    buf += footer;
    return buf;
}

bool readMtz(const std::string &image)
{
    qsys::ObjectPtr pObj(MB_NEW DensityMap());
    MTZ2MapReader reader;
    reader.attach(pObj);
    StrInStream ins(image.data(), static_cast<int>(image.size()));
    const bool bOK = reader.read(ins);
    reader.detach();
    return bOK;
}

}  // namespace

TEST(CCP4MapReaderValidation, AxisOrderMustBeAPermutation)
{
    // MAPC=MAPR=MAPS=0 (seen in broken MRC files) made rotate() write r[-1]
    EXPECT_THROW(readMrc(makeMrc(4, 4, 4, 0, 0, 0)), qlib::FileFormatException);
    EXPECT_THROW(readMrc(makeMrc(4, 4, 4, 1, 1, 2)), qlib::FileFormatException);
    EXPECT_THROW(readMrc(makeMrc(4, 4, 4, 1, 2, 4)), qlib::FileFormatException);
}

TEST(CCP4MapReaderValidation, ZeroMapSizeIsRejected)
{
    // NC=0 left the chunk arrays empty and sliceBytes() dereferenced them
    EXPECT_THROW(readMrc(makeMrc(0, 4, 4, 1, 2, 3)), qlib::FileFormatException);
    EXPECT_THROW(readMrc(makeMrc(4, 4, -1, 1, 2, 3)), qlib::FileFormatException);
}

TEST(MTZ2MapReaderValidation, HeaderLocationInsideHeaderIsRejected)
{
    // nhdrst < 21 made the body length negative
    EXPECT_THROW(readMtz(makeMtz(5, mtzRecord("END"))), qlib::FileFormatException);
}

TEST(MTZ2MapReaderValidation, BodyShorterThanNcolNreflIsRejected)
{
    // 10 words of body (40 bytes) but NCOL*NREFL = 5*100 floats
    std::string footer;
    footer += mtzRecord("NCOL 5 100 0");
    footer += mtzRecord("COLUMN H H 0 0");
    footer += mtzRecord("COLUMN K H 0 0");
    footer += mtzRecord("COLUMN L H 0 0");
    footer += mtzRecord("COLUMN FWT F 0 0");
    footer += mtzRecord("COLUMN PHWT P 0 0");
    footer += mtzRecord("END");
    EXPECT_THROW(readMtz(makeMtz(21 + 10, footer)), qlib::FileFormatException);
}

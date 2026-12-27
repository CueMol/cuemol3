// -*-Mode: C++;-*-
//
// Tests for the CCP4/MRC reader's map kind detection and MRC2014 ORIGIN
// handling, on minimal in-memory MRC files (4 nodes per axis at 1 A
// spacing unless a test says otherwise).
//

#include <gtest/gtest.h>
#include <common.h>
#include <qlib/LString.hpp>
#include <qlib/StringStream.hpp>
#include <qlib/Vector4D.hpp>
#include <cstring>
#include <string>
#include <vector>
#include "xtal/CCP4MapReader.hpp"
#include "xtal/DensityMap.hpp"
#include "xtal_test_util.hpp"

using qlib::LString;
using qlib::StrInStream;
using qlib::Vector4D;
using xtal::CCP4MapReader;
using xtal::DensityMap;
using xtaltest::MrcSpec;
using xtaltest::makeMrc;

namespace {

/// Read the MRC image into a fresh DensityMap; returns the map (owned by
/// the ObjectPtr passed back through rpObj).
DensityMap *readMrc(const std::string &image, qsys::ObjectPtr &rpObj)
{
    DensityMap *pMap = MB_NEW DensityMap();
    rpObj = qsys::ObjectPtr(pMap);

    CCP4MapReader reader;
    reader.attach(rpObj);
    StrInStream ins(image.data(), static_cast<int>(image.size()));
    const bool bOK = reader.read(ins);
    reader.detach();
    if (!bOK)
        return NULL;
    return pMap;
}

}  // namespace

// A cropped crystallographic block: the start indices place it, no
// origin, periodic.
TEST(CCP4MapOrigin, CrystalMapKeepsStartIndices)
{
    MrcSpec sp = MrcSpec::cube(4);
    sp.ispg = 19;
    sp.start[0] = 3;
    sp.start[1] = 4;
    sp.start[2] = 5;
    sp.ncell[0] = sp.ncell[1] = sp.ncell[2] = 24;
    sp.cell[0] = sp.cell[1] = sp.cell[2] = 24.0f;

    qsys::ObjectPtr pObj;
    DensityMap *pMap = readMrc(makeMrc(sp), pObj);
    ASSERT_NE(pMap, nullptr);

    EXPECT_EQ(std::string(pMap->getMapTypeResolvedStr().c_str()), "xtal");
    EXPECT_TRUE(pMap->isPeriodic());
    EXPECT_EQ(pMap->getStartCol(), 3);
    EXPECT_EQ(pMap->getStartRow(), 4);
    EXPECT_EQ(pMap->getStartSec(), 5);
    EXPECT_TRUE(pMap->getOrigin().isZero3D());
    EXPECT_EQ(pMap->getColNo(), 4);
    EXPECT_EQ(pMap->getColInterval(), 24);
}

// An MRC2014 cryo-EM volume with ORIGIN: the map is non-periodic and grid
// index (0,0,0) sits at ORIGIN.
TEST(CCP4MapOrigin, EMMapUsesOrigin)
{
    MrcSpec sp = MrcSpec::cube(4);
    sp.ispg = 1;
    sp.nversion = 20140;
    sp.exttyp = "MRCO";
    sp.origin[0] = 10.0f;
    sp.origin[1] = 20.0f;
    sp.origin[2] = 30.0f;

    qsys::ObjectPtr pObj;
    DensityMap *pMap = readMrc(makeMrc(sp), pObj);
    ASSERT_NE(pMap, nullptr);

    EXPECT_EQ(std::string(pMap->getMapTypeResolvedStr().c_str()), "em");
    EXPECT_FALSE(pMap->isPeriodic());
    const Vector4D o = pMap->getOrigin();
    EXPECT_NEAR(o.x(), 10.0, 1e-6);
    EXPECT_NEAR(o.y(), 20.0, 1e-6);
    EXPECT_NEAR(o.z(), 30.0, 1e-6);

    const Vector4D p0 = pMap->convToOrth(Vector4D(0, 0, 0));
    EXPECT_NEAR(p0.x(), 10.0, 1e-6);
    EXPECT_NEAR(p0.y(), 20.0, 1e-6);
    EXPECT_NEAR(p0.z(), 30.0, 1e-6);

    // 4-grid, 4 A cell: 1 A spacing, block center 2 A from the origin
    const Vector4D c = pMap->getCenter();
    EXPECT_NEAR(c.x(), 12.0, 1e-6);
    EXPECT_NEAR(c.y(), 22.0, 1e-6);
    EXPECT_NEAR(c.z(), 32.0, 1e-6);
}

// ORIGIN takes precedence over non-zero start indices (both set is a
// writer inconsistency; ChimeraX applies the same rule).
TEST(CCP4MapOrigin, OriginOverridesStartIndices)
{
    MrcSpec sp = MrcSpec::cube(4);
    sp.ispg = 1;
    sp.nversion = 20140;
    sp.start[0] = 7;
    sp.start[1] = 8;
    sp.start[2] = 9;
    sp.origin[0] = -5.0f;

    qsys::ObjectPtr pObj;
    DensityMap *pMap = readMrc(makeMrc(sp), pObj);
    ASSERT_NE(pMap, nullptr);

    EXPECT_EQ(std::string(pMap->getMapTypeResolvedStr().c_str()), "em");
    EXPECT_EQ(pMap->getStartCol(), 0);
    EXPECT_EQ(pMap->getStartRow(), 0);
    EXPECT_EQ(pMap->getStartSec(), 0);
    EXPECT_NEAR(pMap->getOrigin().x(), -5.0, 1e-6);
}

// The detection sees the header as the reader decoded it: the labels come
// from the header tail (past the 208-byte block) and make a P1 map without
// any other evidence an EM map, and the samples after them are still read
// correctly.
TEST(CCP4MapOrigin, LabelsReachTheKindDetection)
{
    MrcSpec sp = MrcSpec::cube(4);
    sp.ispg = 1;
    qsys::ObjectPtr pObj0;
    DensityMap *pMap0 = readMrc(makeMrc(sp), pObj0);
    ASSERT_NE(pMap0, nullptr);
    EXPECT_EQ(std::string(pMap0->getMapTypeResolvedStr().c_str()), "xtal");

    sp.labels.push_back("::::EMDataBank.org::::EMD-9999::::");
    qsys::ObjectPtr pObj;
    DensityMap *pMap = readMrc(makeMrc(sp), pObj);
    ASSERT_NE(pMap, nullptr);
    EXPECT_EQ(std::string(pMap->getMapTypeResolvedStr().c_str()), "em");

    float vmin = 1e30f, vmax = -1e30f;
    for (int k = 0; k < 4; ++k)
        for (int j = 0; j < 4; ++j)
            for (int i = 0; i < 4; ++i) {
                vmin = std::min(vmin, xtaltest::sampleAt(i, j, k));
                vmax = std::max(vmax, xtaltest::sampleAt(i, j, k));
            }
    EXPECT_NEAR(pMap->getMaxDensity(), vmax, 1e-6);
    EXPECT_NEAR(pMap->getMinDensity(), vmin, 1e-6);
    EXPECT_NEAR(pMap->atFloat(1, 2, 3), xtaltest::sampleAt(1, 2, 3), 0.05);
}

// The user override survives on the object: the detection only sets the
// fallback of the auto mode.
TEST(CCP4MapOrigin, UserOverrideWinsOverDetection)
{
    MrcSpec sp = MrcSpec::cube(4);
    sp.ispg = 0;
    qsys::ObjectPtr pObj;
    DensityMap *pMap = readMrc(makeMrc(sp), pObj);
    ASSERT_NE(pMap, nullptr);
    EXPECT_EQ(pMap->getDetectedMapType(), DensityMap::MAPTYPE_EM);

    pMap->setMapType(DensityMap::MAPTYPE_XTAL);
    EXPECT_EQ(std::string(pMap->getMapTypeResolvedStr().c_str()), "xtal");
    EXPECT_TRUE(pMap->isPeriodic());
}

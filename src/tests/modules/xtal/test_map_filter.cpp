// -*-Mode: C++;-*-
//
// Tests for the reciprocal-space B-factor filter of DensityMap
// (filter_bfactor / filter_dmin): the float samples are the source and the
// 8-bit samples are rebuilt from them, the filter is the Gaussian its B
// says it is on a zero-padded anisotropic grid, a non-periodic map does not
// wrap around, a strong sharpening stays finite, a filter set before the
// data is read is applied when the reader detaches, and the deferred
// update skips the recalculation a realtime commit would otherwise repeat.
//

#include <gtest/gtest.h>
#include <common.h>
#include <qlib/LExceptions.hpp>
#include <qlib/StringStream.hpp>
#include <cmath>
#include <string>
#include <vector>
#include "xtal/DensityMap.hpp"
#include "xtal/QdfDenMapReader.hpp"
#include "xtal/QdfDenMapWriter.hpp"

using qlib::StrInStream;
using qlib::StrOutStream;
using xtal::DensityMap;
using xtal::QdfDenMapReader;
using xtal::QdfDenMapWriter;

namespace {

// A non-cubic box with a different grid spacing on every axis (0.5, 0.6,
// 0.4 angstrom), stored as a part of a twice larger cell.
const int NC = 48, NR = 40, NS = 60;
const double GC = 0.5, GR = 0.6, GS = 0.4;

/// Gaussian blob (sigma in angstrom) centred at the grid point (ci,cj,ck)
std::vector<float> blob(double sigma, double ci, double cj, double ck)
{
    std::vector<float> d(size_t(NC) * NR * NS);
    for (int k = 0; k < NS; ++k)
        for (int j = 0; j < NR; ++j)
            for (int i = 0; i < NC; ++i) {
                const double x = (i - ci) * GC, y = (j - cj) * GR, z = (k - ck) * GS;
                d[size_t(i) + (size_t(j) + size_t(k) * NR) * NC] =
                    float(std::exp(-(x * x + y * y + z * z) / (2.0 * sigma * sigma)));
            }
    return d;
}

/// The grid parameters of the test map. Deliberately callable after the
/// samples are stored, as the CCP4 and MTZ readers do.
void setGeom(DensityMap *pMap)
{
    pMap->setMapParams(0, 0, 0, NC * 2, NR * 2, NS * 2);
    pMap->setXtalParams(NC * 2 * GC, NR * 2 * GR, NS * 2 * GS, 90.0, 90.0, 90.0, 1);
}

DensityMap *makeMap(qsys::ObjectPtr &rpObj, const std::vector<float> &data, bool bKeepFloat)
{
    DensityMap *pMap = MB_NEW DensityMap();
    rpObj = qsys::ObjectPtr(pMap);
    pMap->setDetectedMapType(DensityMap::MAPTYPE_EM);
    pMap->setMapFloatArray(data.data(), NC, NR, NS, 0, 1, 2, bKeepFloat);
    setGeom(pMap);
    return pMap;
}

std::vector<unsigned char> bytesOf(const DensityMap *pMap)
{
    std::vector<unsigned char> b;
    b.reserve(size_t(NC) * NR * NS);
    for (int k = 0; k < NS; ++k)
        for (int j = 0; j < NR; ++j)
            for (int i = 0; i < NC; ++i)
                b.push_back(pMap->atByte(i, j, k));
    return b;
}

/// Variance (angstrom^2) of the density along one axis through the blob
double varianceAlong(const DensityMap *pMap, int axis)
{
    const double grid[3] = {GC, GR, GS};
    const int n[3] = {NC, NR, NS};
    const int c[3] = {NC / 2, NR / 2, NS / 2};
    // the 8-bit samples are floored to their bin: add half a step back
    const double half = 0.5 * pMap->getLevelStep();
    double sw = 0.0, swx = 0.0, swxx = 0.0;
    for (int t = 0; t < n[axis]; ++t) {
        int p[3] = {c[0], c[1], c[2]};
        p[axis] = t;
        // (only inside the blob: a pedestal on the empty tail would count
        // as width)
        if (pMap->atByte(p[0], p[1], p[2]) == 0)
            continue;
        const double v = pMap->atFloat(p[0], p[1], p[2]) + half;
        const double x = t * grid[axis];
        sw += v;
        swx += v * x;
        swxx += v * x * x;
    }
    const double mean = swx / sw;
    return swxx / sw - mean * mean;
}

}  // namespace

// The float samples are the data: turning the filter off again restores
// the very 8-bit samples the map was loaded with, and a loaded map without
// float samples refuses the filter rather than computing from 8 bits.
TEST(MapFilterTest, FloatSamplesAreTheSource)
{
    qsys::ObjectPtr pObj;
    DensityMap *pMap = makeMap(pObj, blob(1.5, NC / 2, NR / 2, NS / 2), true);
    ASSERT_TRUE(pMap->hasFloatMap());
    const std::vector<unsigned char> orig = bytesOf(pMap);

    pMap->setFilterBfactor(80.0);
    EXPECT_NE(bytesOf(pMap), orig);
    pMap->setFilterBfactor(0.0);
    EXPECT_EQ(bytesOf(pMap), orig);

    qsys::ObjectPtr pObj8;
    DensityMap *pMap8 = makeMap(pObj8, blob(1.5, NC / 2, NR / 2, NS / 2), false);
    ASSERT_FALSE(pMap8->hasFloatMap());
    EXPECT_THROW(pMap8->setFilterBfactor(80.0), qlib::RuntimeException);
    EXPECT_EQ(pMap8->getFilterBfactor(), 0.0);
}

// exp(-B s^2 / 4) is a real-space Gaussian of sigma^2 = B / (8 pi^2): a
// blob of sigma0 widens to sigma0^2 + B / (8 pi^2) on every axis. The map
// is a zero-padded part of its cell with three different grid spacings, so
// the Fourier index of the padded box has to be rescaled to the cell.
TEST(MapFilterTest, BlurWidthFollowsBfactor)
{
    const double sigma0 = 1.2, bfac = 60.0;
    qsys::ObjectPtr pObj;
    DensityMap *pMap = makeMap(pObj, blob(sigma0, NC / 2, NR / 2, NS / 2), true);

    pMap->setFilterBfactor(bfac);

    const double expected = sigma0 * sigma0 + bfac / (8.0 * M_PI * M_PI);
    for (int axis = 0; axis < 3; ++axis)
        EXPECT_NEAR(varianceAlong(pMap, axis), expected, 0.04 * expected) << "axis " << axis;
}

// A non-periodic (cryo-EM) map is zero-padded: a blob on one face does not
// leak to the opposite face.
TEST(MapFilterTest, NonPeriodicMapDoesNotWrapAround)
{
    qsys::ObjectPtr pObj;
    DensityMap *pMap = makeMap(pObj, blob(1.0, 1, NR / 2, NS / 2), true);

    pMap->setFilterBfactor(200.0);

    const double peak = pMap->getMaxDensity();
    ASSERT_GT(peak, 0.0);
    EXPECT_LT(pMap->atFloat(NC - 1, NR / 2, NS / 2), 0.01 * peak);
    EXPECT_GT(pMap->atFloat(4, NR / 2, NS / 2), 0.1 * peak);
}

// A sharpening weight beyond the float32 range (exp() of more than ~88)
// must not turn the map into NaN / Inf.
TEST(MapFilterTest, StrongSharpeningStaysFinite)
{
    qsys::ObjectPtr pObj;
    DensityMap *pMap = makeMap(pObj, blob(1.5, NC / 2, NR / 2, NS / 2), true);

    pMap->setFilterDmin(0.05);   // no effective limit on this grid
    pMap->setFilterBfactor(-2000.0);

    EXPECT_TRUE(std::isfinite(pMap->getMinDensity()));
    EXPECT_TRUE(std::isfinite(pMap->getMaxDensity()));
    EXPECT_TRUE(std::isfinite(pMap->getRmsdDensity()));
    EXPECT_GT(pMap->getMaxDensity(), pMap->getMinDensity());
}

// A scene file restores the properties before the reader runs, and the
// CCP4 / MTZ readers store the samples before the cell and the grid
// intervals: the pending filter is applied when the reader detaches, with
// the same result as filtering a loaded map.
TEST(MapFilterTest, PendingFilterIsAppliedWhenTheReaderDetaches)
{
    const std::vector<float> data = blob(1.2, NC / 2, NR / 2, NS / 2);
    qsys::ObjectPtr pRefObj;
    DensityMap *pRef = makeMap(pRefObj, data, true);
    pRef->setFilterBfactor(60.0);

    DensityMap *pMap = MB_NEW DensityMap();
    qsys::ObjectPtr pObj(pMap);
    pMap->setDetectedMapType(DensityMap::MAPTYPE_EM);
    pMap->setFilterBfactor(60.0);   // not loaded yet: only stored
    // a pending filter keeps the float samples whatever the reader's policy
    ASSERT_TRUE(pMap->wantsFloatMap(false, 1.0, 1.0e9));
    pMap->setMapFloatArray(data.data(), NC, NR, NS, 0, 1, 2, true);
    setGeom(pMap);
    pMap->readerDetached();

    EXPECT_EQ(bytesOf(pMap), bytesOf(pRefObj.isnull() ? NULL : pRef));
    EXPECT_NEAR(pMap->getRmsdDensity(), pRef->getRmsdDensity(), 1e-9);
}

// The QDF chunk of a map with float samples holds the float samples (MAP3)
// and not the 8-bit ones; reading it back rebuilds the same display
// samples, with the filter of the scene applied.
TEST(MapFilterTest, QdfKeepsFloatSamples)
{
    qsys::ObjectPtr pSrcObj;
    DensityMap *pSrc = makeMap(pSrcObj, blob(1.2, NC / 2, NR / 2, NS / 2), true);
    pSrc->setDataResolution(2.5);
    pSrc->setFilterBfactor(60.0);

    QdfDenMapWriter writer;
    writer.attach(pSrcObj);
    StrOutStream outs;
    writer.write(outs);
    writer.detach();
    outs.close();
    int nsize = 0;
    char *p = outs.getData(nsize);
    const std::string image(p, size_t(nsize));
    delete[] p;
    EXPECT_NE(image.find("MAP3"), std::string::npos);

    DensityMap *pDst = MB_NEW DensityMap();
    qsys::ObjectPtr pDstObj(pDst);
    pDst->setFilterBfactor(60.0);   // the scene's property, restored first
    QdfDenMapReader reader;
    reader.attach(pDstObj);
    StrInStream ins(image.data(), int(image.size()));
    ASSERT_TRUE(reader.read(ins));
    reader.detach();

    ASSERT_TRUE(pDst->hasFloatMap());
    EXPECT_NEAR(pDst->getDataResolution(), 2.5, 1e-6);
    EXPECT_EQ(bytesOf(pDst), bytesOf(pSrc));

    // the unfiltered samples survived too
    pSrc->setFilterBfactor(0.0);
    pDst->setFilterBfactor(0.0);
    EXPECT_EQ(bytesOf(pDst), bytesOf(pSrc));
}

// A realtime commit writes "back to the pre-drag value" and then "the new
// value" again although the last preview already built the new samples.
// Between beginFilterUpdate() and endFilterUpdate() neither write runs an
// inverse FFT, and a failing endFilterUpdate() does not leave the map
// deferred.
TEST(MapFilterTest, DeferredUpdateSkipsRedundantWork)
{
    qsys::ObjectPtr pObj;
    DensityMap *pMap = makeMap(pObj, blob(1.5, NC / 2, NR / 2, NS / 2), true);

    pMap->setFilterBfactor(40.0);   // the last preview frame
    const int n0 = pMap->getFilterApplyCount();
    ASSERT_GT(n0, 0);

    pMap->beginFilterUpdate();
    pMap->setFilterBfactor(0.0);    // restore the pre-drag value
    pMap->setFilterBfactor(40.0);   // the committed value
    pMap->endFilterUpdate();
    EXPECT_EQ(pMap->getFilterApplyCount(), n0);

    // a B whose padding cannot be allocated is refused at the end of the
    // deferred block ...
    pMap->beginFilterUpdate();
    pMap->setFilterBfactor(1.0e12);
    EXPECT_THROW(pMap->endFilterUpdate(), qlib::RuntimeException);

    // ... and the setters calculate again afterwards
    pMap->setFilterBfactor(20.0);
    EXPECT_GT(pMap->getFilterApplyCount(), n0);
}

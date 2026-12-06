// -*-Mode: C++;-*-
//
// MapMeshRenderer (contour) dust_size / dust_metric: the connected pieces of
// the contour mesh are measured and the small ones hidden; a dust change on
// a built mesh only moves the cut.
//

#include "../surface/atom_color_test_util.hpp"

#include <cmath>
#include "xtal/DensityMap.hpp"
#include "xtal/MapMeshRenderer.hpp"
#include "xtal/MapRenderer.hpp"

using namespace atomcoltest;
using xtal::MapMeshRenderer;

namespace {

class MapMeshDustTest : public SceneFixture
{
protected:
    /// Map of a 1 A grid (origin 0) with a large sphere (radius 7, center
    /// x=10) and a small one (radius 2.5, center x=24); the field is the
    /// distance below the nearer sphere's surface.
    MapMeshRenderer *addMap(const char *name)
    {
        const int n = 32;
        std::vector<float> data(n * n * n);
        for (int k = 0; k < n; ++k)
            for (int j = 0; j < n; ++j)
                for (int i = 0; i < n; ++i) {
                    auto d = [&](double cx, double r) {
                        const double dx = i - cx, dy = j - 16.0, dz = k - 16.0;
                        return r - std::sqrt(dx * dx + dy * dy + dz * dz);
                    };
                    data[i + (j + k * n) * n] = float(std::max(d(10.0, 7.0), d(24.0, 2.5)));
                }
        xtal::DensityMap *pMap = MB_NEW xtal::DensityMap();
        pMap->setMapFloatArray(data.data(), n, n, n, 0, 1, 2);
        pMap->setMapParams(0, 0, 0, n, n, n);
        pMap->setXtalParams(n, n, n, 90.0, 90.0, 90.0);
        qsys::ObjectPtr pObj(pMap);
        pObj->setName(name);
        m_pScene->addObject(pObj);

        qsys::RendererPtr pRend = pObj->createRenderer("contour");
        MapMeshRenderer *pMMR = dynamic_cast<MapMeshRenderer *>(pRend.get());
        pMMR->setUsePBC(false);
        pMMR->setRegionMode(xtal::MapRenderer::REGION_FULL);
        pMMR->setLod(1);
        pMMR->setUseAbsLev(true);
        pMMR->setLevel(0.5);
        return pMMR;
    }

    /// Number of line vertices drawn, and how many of them lie on the large
    /// sphere's side (x < 20 A)
    static size_t drawnVerts(MapMeshRenderer *pMMR, size_t *pnLarge = nullptr)
    {
        RecordDC dl(true);
        pMMR->render(&dl);
        if (pnLarge != nullptr) {
            *pnLarge = 0;
            for (const auto &v : dl.m_verts)
                if (v.first.x() < 20.0) ++(*pnLarge);
        }
        return dl.m_verts.size();
    }
};

}  // namespace

// The size and size_rank metrics hide exactly the small sphere: what is left
// is every line of the large sphere. If the end-point keys failed to join
// the three families of contour lines (the large sphere split into loops),
// part of the large sphere would be cut as dust too and the counts would
// differ.
TEST_F(MapMeshDustTest, HidesTheSmallPieceOnly)
{
    MapMeshRenderer *pMMR = addMap("both");

    size_t nBig = 0;
    const size_t nAll = drawnVerts(pMMR, &nBig);
    ASSERT_GT(nBig, 0u);
    ASSERT_GT(nAll, nBig);

    // the large sphere is ~14 A across, the small one ~5 A
    pMMR->setDustSize(8.0);
    EXPECT_EQ(drawnVerts(pMMR), nBig) << "size 8";

    pMMR->setDustMetric(MapMeshRenderer::DUST_SIZE_RANK);
    pMMR->setDustSize(1.0);
    EXPECT_EQ(drawnVerts(pMMR), nBig) << "size_rank 1";

    pMMR->setDustSize(0.0);
    EXPECT_EQ(drawnVerts(pMMR), nAll) << "disabled";
}

// A dust_size or dust_metric change on a built mesh keeps the segment cache
// (the crossings are not regenerated) and the next draw emits the new cut;
// any other change drops it. The cache state is checked before redrawing,
// since a redraw would rebuild a wrongly dropped cache.
TEST_F(MapMeshDustTest, DustChangeKeepsTheSegmentCache)
{
    MapMeshRenderer *pMMR = addMap("both");
    pMMR->setDustSize(1.0);  // both spheres kept, pieces labeled
    size_t nBig = 0;
    const size_t nAll = drawnVerts(pMMR, &nBig);
    ASSERT_TRUE(pMMR->isSegCacheValid());

    pMMR->setDustSize(8.0);
    EXPECT_TRUE(pMMR->isSegCacheValid()) << "size change";
    EXPECT_EQ(drawnVerts(pMMR), nBig);

    // size_rank 8 keeps both pieces again
    pMMR->setDustMetric(MapMeshRenderer::DUST_SIZE_RANK);
    EXPECT_TRUE(pMMR->isSegCacheValid()) << "metric change";
    EXPECT_EQ(drawnVerts(pMMR), nAll);

    pMMR->setLevel(1.0);
    EXPECT_FALSE(pMMR->isSegCacheValid()) << "level change";
}

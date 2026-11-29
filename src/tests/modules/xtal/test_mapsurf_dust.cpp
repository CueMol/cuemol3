// -*-Mode: C++;-*-
//
// MapSurfRenderer dust_size / dust_metric: the connected surface pieces are
// measured and the small ones hidden, on the generated surface object and on
// the display path; a dust_size change on a built mesh only moves the cut.
//

#include "../surface/atom_color_test_util.hpp"

#include <cmath>
#include <qlib/LDOM2Tree.hpp>
#include "surface/MolSurfObj.hpp"
#include "xtal/DensityMap.hpp"
#include "xtal/MapRenderer.hpp"
#include "xtal/MapSurfRenderer.hpp"

using namespace atomcoltest;
using xtal::MapSurfRenderer;

namespace {

class ProbeMapSurf : public MapSurfRenderer
{
public:
    using MapSurfRenderer::getDisplayedVertCount;
    using MapSurfRenderer::isMeshCacheValid;
};

class MapSurfDustTest : public SceneFixture
{
protected:
    /// Map of a 1 A grid (origin 0) with a large sphere (radius 7, center
    /// x=10) and a small one (radius 2.5, center x=24); the field is the
    /// distance below the nearer sphere's surface.
    ProbeMapSurf *addMap(const char *name)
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

        ProbeMapSurf *pMSR = MB_NEW ProbeMapSurf();
        qsys::RendererPtr pRend(pMSR);
        pMSR->resetAllProps();
        pObj->attachRenderer(pRend);
        pMSR->setUsePBC(false);
        pMSR->setRegionMode(xtal::MapRenderer::REGION_FULL);
        pMSR->setLod(1);
        pMSR->setUseAbsLev(true);
        pMSR->setLevel(0.5);
        return pMSR;
    }

    /// Vertex count of the generated surface object, and how many of them
    /// lie on the large sphere's side (x < 20 A)
    static int genSurfVerts(MapSurfRenderer *pMSR, int *pnLarge = nullptr)
    {
        qsys::ObjectPtr pObj = pMSR->generateSurfObj();
        surface::MolSurfObj *pSurf = dynamic_cast<surface::MolSurfObj *>(pObj.get());
        if (pSurf == nullptr) return -1;
        const int nv = pSurf->getVertSize();
        if (pnLarge != nullptr) {
            *pnLarge = 0;
            for (int i = 0; i < nv; ++i)
                if (pSurf->getVertAt(i).x < 20.0f) ++(*pnLarge);
        }
        return nv;
    }
};

}  // namespace

// The threshold and rank metrics hide exactly the small sphere: what is left
// is every vertex of the large sphere. If the vertex keys failed to join the
// cells (the large sphere split into pieces), part of the large sphere would
// be cut as dust too and the counts would differ.
TEST_F(MapSurfDustTest, HidesTheSmallPieceOnly)
{
    ProbeMapSurf *pBoth = addMap("both");

    int nBig = 0;
    const int nAll = genSurfVerts(pBoth, &nBig);
    ASSERT_GT(nBig, 0);
    ASSERT_GT(nAll, nBig);

    // the large sphere is ~14 A across, the small one ~5 A
    pBoth->setDustSize(8.0);
    EXPECT_EQ(genSurfVerts(pBoth), nBig) << "size 8";

    pBoth->setDustMetric(MapSurfRenderer::DUST_SIZE_RANK);
    pBoth->setDustSize(1.0);
    EXPECT_EQ(genSurfVerts(pBoth), nBig) << "size_rank 1";

    pBoth->setDustSize(0.0);
    EXPECT_EQ(genSurfVerts(pBoth), nAll) << "disabled";
}

// On the display path, a dust_size or dust_metric change on a built mesh
// keeps the mesh cache (no marching-cubes rebuild) and only moves the cut;
// the next draw emits the new prefix. The cache state is checked before
// redrawing, since a redraw would rebuild a wrongly dropped cache.
TEST_F(MapSurfDustTest, DustChangeKeepsTheMeshCache)
{
    ProbeMapSurf *pMSR = addMap("both");
    pMSR->setDustSize(1.0);  // both spheres kept, pieces labeled

    RecordDC dl(true);
    pMSR->render(&dl);
    ASSERT_TRUE(pMSR->isMeshCacheValid());
    const size_t nAll = pMSR->getDisplayedVertCount();
    ASSERT_EQ(dl.m_verts.size(), nAll);

    pMSR->setDustSize(8.0);
    EXPECT_TRUE(pMSR->isMeshCacheValid()) << "size change";
    const size_t nBig = pMSR->getDisplayedVertCount();
    EXPECT_LT(nBig, nAll);
    EXPECT_GT(nBig, 0u);

    // size_rank 8 keeps both pieces again
    pMSR->setDustMetric(MapSurfRenderer::DUST_SIZE_RANK);
    EXPECT_TRUE(pMSR->isMeshCacheValid()) << "metric change";
    EXPECT_EQ(pMSR->getDisplayedVertCount(), nAll);

    pMSR->setDustMetric(MapSurfRenderer::DUST_SIZE);
    RecordDC dl2(true);
    pMSR->render(&dl2);
    EXPECT_EQ(dl2.m_verts.size(), nBig);
}

// The defaults are not stored (old files and output are unchanged), and the
// set values survive writing and reading the renderer.
TEST_F(MapSurfDustTest, PropsRoundTrip)
{
    ProbeMapSurf *pMSR = addMap("both");
    EXPECT_TRUE(pMSR->isPropDefault("dust_size"));
    EXPECT_TRUE(pMSR->isPropDefault("dust_metric"));

    pMSR->setDustSize(20.0);
    pMSR->setDustMetric(MapSurfRenderer::DUST_VOLUME_RANK);
    qlib::LDom2Node node;
    pMSR->writeTo2(&node);

    ProbeMapSurf *pReread = addMap("reread");
    pReread->readFrom2(&node);
    EXPECT_DOUBLE_EQ(pReread->getDustSize(), 20.0);
    EXPECT_EQ(pReread->getDustMetric(), MapSurfRenderer::DUST_VOLUME_RANK);
}

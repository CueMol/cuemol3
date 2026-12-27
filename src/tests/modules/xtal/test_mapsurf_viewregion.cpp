// -*-Mode: C++;-*-
//
// Tests for the view-driven region refinement of the map renderers in full
// region mode (MapRenderer, exercised through MapSurfRenderer): the marched
// region is the map block clipped to the padded view box (and the molecule
// boundary box), the stride follows the cell budget of that region, and a
// view change rebuilds only when the box left the marched region or a finer
// stride became possible.
//

#include <gtest/gtest.h>
#include <common.h>
#include <qlib/LString.hpp>
#include <qlib/Vector4D.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
#include "molstr/ElemSym.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/ResidIndex.hpp"
#include "xtal/DensityMap.hpp"
#include "xtal/MapRenderer.hpp"
#include "xtal/MapSurfRenderer.hpp"
#include "xtal_test_util.hpp"

using qlib::LString;
using qlib::Vector4D;
using xtal::DensityMap;
using xtal::MapRenderer;
using xtal::MapSurfRenderer;

namespace {

class MapViewRegionTest : public ::testing::Test {
protected:
    qsys::ScenePtr m_pScene;
    qsys::ObjectPtr m_pObj;
    qsys::RendererPtr m_pRend;
    DensityMap *m_pMap;
    MapSurfRenderer *m_pMSR;

    /// 127^3 = 2.05 M cells: above the 1 Mcell budget at stride 1 and
    /// below it at stride 2.
    static const int N = 128;

    void SetUp() override
    {
        m_pScene = qsys::SceneManager::getInstance()->createScene();

        m_pMap = MB_NEW DensityMap();
        xtaltest::setGaussianBlob(m_pMap, N);
        m_pMap->setDetectedMapType(DensityMap::MAPTYPE_EM);

        m_pObj = qsys::ObjectPtr(m_pMap);
        m_pObj->setName("viewmap");
        m_pScene->addObject(m_pObj);

        m_pRend = m_pObj->createRenderer("isosurf");
        m_pMSR = dynamic_cast<MapSurfRenderer *>(m_pRend.get());
        ASSERT_NE(m_pMSR, nullptr);
        ASSERT_EQ(m_pMSR->getEffectiveRegionMode(), MapRenderer::REGION_FULL);
        m_pMSR->setLodBudget(1);
    }

    void TearDown() override
    {
        qsys::SceneManager::getInstance()->destroyScene(m_pScene->getUID());
    }

    void region(int lo[3], int hi[3], int &step)
    {
        m_pMSR->computeFullRegion(m_pMap, lo, hi, step);
    }

    static void expectRange(const int lo[3], const int hi[3], int elo, int ehi)
    {
        for (int a = 0; a < 3; ++a) {
            EXPECT_EQ(lo[a], elo) << "axis " << a;
            EXPECT_EQ(hi[a], ehi) << "axis " << a;
        }
    }

    /// Run the gen-surf path, which sets the marched region like a render
    void march()
    {
        qsys::ObjectPtr pSurf = m_pMSR->generateSurfObj();
        ASSERT_FALSE(pSurf.isnull());
    }
};

}  // namespace

// The region is the block clipped to the padded view box (1.5x the half
// size), and its stride is the budget stride of the clipped region: without
// a view box, or with one that misses the block altogether, the whole block
// is marched at stride 2; a smaller region fits the budget at stride 1.
TEST_F(MapViewRegionTest, ViewBoxClipsRegionAndSetsStride)
{
    int lo[3], hi[3], step;
    region(lo, hi, step);
    expectRange(lo, hi, 0, N - 1);
    EXPECT_EQ(step, 2);

    struct Row {
        double center;  // on every axis
        int lo, hi, step;
        const char *what;
    };
    const Row rows[] = {
        {64.0, 34, 94, 1, "inside the block"},
        {0.0, 0, 30, 1, "at the block edge: clipped to the block"},
        {1000.0, 0, N - 1, 2, "outside the block: falls back to the block"},
    };
    for (const Row &r : rows) {
        SCOPED_TRACE(r.what);
        m_pMSR->setViewBox(Vector4D(r.center, r.center, r.center), 20.0);
        region(lo, hi, step);
        expectRange(lo, hi, r.lo, r.hi);
        EXPECT_EQ(step, r.step);
    }
}

// The explicit lod stride wins over the budget; the view box still clips.
TEST_F(MapViewRegionTest, ExplicitLodOverridesBudget)
{
    m_pMSR->setViewBox(Vector4D(64, 64, 64), 20.0);
    m_pMSR->setLod(4);
    int lo[3], hi[3], step;
    region(lo, hi, step);
    expectRange(lo, hi, 34, 94);
    EXPECT_EQ(step, 4);
}

// zoom_refine off: the view box is ignored and no view update rebuilds.
TEST_F(MapViewRegionTest, DisabledRefineIgnoresViewBox)
{
    m_pMSR->setZoomRefine(false);
    m_pMSR->setViewBox(Vector4D(64, 64, 64), 20.0);
    int lo[3], hi[3], step;
    region(lo, hi, step);
    expectRange(lo, hi, 0, N - 1);
    EXPECT_EQ(step, 2);
    march();
    EXPECT_FALSE(m_pMSR->updateViewRegion());
}

// The molecule boundary box clips the region (the boundary masks every
// cell outside it anyway).
TEST_F(MapViewRegionTest, BoundaryBoxClipsRegion)
{
    molstr::MolCoordPtr pMol(MB_NEW molstr::MolCoord());
    const double apos[2][3] = {{60.0, 60.0, 60.0}, {70.0, 70.0, 70.0}};
    for (int i = 0; i < 2; ++i) {
        molstr::MolAtomPtr pAtom(MB_NEW molstr::MolAtom());
        pAtom->setParentUID(pMol->getUID());
        pAtom->setName(LString::format("A%d", i));
        pAtom->setElement(molstr::ElemSym::C);
        pAtom->setChainName("A");
        pAtom->setResIndex(molstr::ResidIndex(1));
        pAtom->setResName("RES");
        pAtom->setPos(Vector4D(apos[i][0], apos[i][1], apos[i][2]));
        pMol->appendAtom(pAtom);
    }
    qsys::ObjectPtr pMolObj = qsys::ObjectPtr(pMol);
    pMolObj->setName("bndmol");
    m_pScene->addObject(pMolObj);

    m_pMSR->setBndryMolName("bndmol");
    m_pMSR->setBndryRng(5.0);
    m_pMSR->setupMolBndry();

    int lo[3], hi[3], step;
    region(lo, hi, step);
    expectRange(lo, hi, 55, 75);
    EXPECT_EQ(step, 1);
}

// A view update rebuilds only when it has to. Before the first march every
// update requests a build. Afterwards the (unpadded) view box is tested
// against the marched region: a pan or a zoom out that stays inside does not
// rebuild (the padding absorbs it, and the finer surface on screen is kept),
// leaving the region does, and a view that left the map keeps what is shown.
TEST_F(MapViewRegionTest, ViewUpdateRebuildsOnlyWhenTheBoxLeavesTheRegion)
{
    m_pMSR->setViewBox(Vector4D(64, 64, 64), 20.0);
    EXPECT_TRUE(m_pMSR->updateViewRegion());

    struct Row {
        double cx, half;
        bool rebuild;
        const char *what;
    };
    const Row rows[] = {
        {66.0, 20.0, false, "pan: box [46,86]"},
        {72.0, 20.0, false, "pan: box [52,92]"},
        {90.0, 20.0, true, "pan: box [70,110] passes 94"},
        {64.0, 25.0, false, "zoom out: box [39,89]"},
        {64.0, 40.0, true, "zoom out: box [24,104]"},
        {1000.0, 20.0, false, "view outside the map"},
    };
    bool bMarched = false;
    for (const Row &r : rows) {
        if (!bMarched) {
            // a requested build drops the marched region: march it again
            m_pMSR->setViewBox(Vector4D(64, 64, 64), 20.0);
            march();  // region [34,94], stride 1
        }
        const double cyz = (r.cx == 1000.0) ? 1000.0 : 64.0;
        m_pMSR->setViewBox(Vector4D(r.cx, cyz, cyz), r.half);
        const bool bRebuild = m_pMSR->updateViewRegion();
        EXPECT_EQ(bRebuild, r.rebuild) << r.what;
        bMarched = !bRebuild;
    }
}

// Zooming in shrinks the region so a finer stride fits: rebuild.
TEST_F(MapViewRegionTest, ZoomInRefines)
{
    m_pMSR->setViewBox(Vector4D(64, 64, 64), 100.0);
    march();  // whole block, stride 2

    m_pMSR->setViewBox(Vector4D(64, 64, 64), 20.0);
    EXPECT_TRUE(m_pMSR->updateViewRegion());
    march();  // [34,94], stride 1
    int lo[3], hi[3], step;
    region(lo, hi, step);
    EXPECT_EQ(step, 1);
}

// Box region mode (a crystallographic map) never refines from the view.
TEST_F(MapViewRegionTest, BoxModeIgnoresViewUpdates)
{
    m_pMap->setMapType(DensityMap::MAPTYPE_XTAL);
    ASSERT_EQ(m_pMSR->getEffectiveRegionMode(), MapRenderer::REGION_BOX);
    m_pMSR->setViewBox(Vector4D(64, 64, 64), 20.0);
    EXPECT_FALSE(m_pMSR->updateViewRegion());
}

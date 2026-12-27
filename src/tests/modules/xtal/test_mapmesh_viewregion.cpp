// -*-Mode: C++;-*-
//
// Tests for the contour renderer (MapMeshRenderer) on top of the region
// logic of MapRenderer (tested in test_mapsurf_viewregion.cpp): how the
// region of the full region mode becomes the contour's start / sample
// count fields and crossing buffers, that a generated contour records its
// region for the view updates, the box range of a crystallographic map, and
// that every map renderer exposes the lod / lod_budget / zoom_refine
// properties.
//

#include <gtest/gtest.h>
#include <common.h>
#include <qlib/LString.hpp>
#include <qlib/Vector4D.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
#include <string>
#include "xtal/DensityMap.hpp"
#include "xtal/MapMeshRenderer.hpp"
#include "xtal/MapRenderer.hpp"
#include "xtal_test_util.hpp"

using qlib::LString;
using qlib::Vector4D;
using xtal::DensityMap;
using xtal::MapMeshRenderer;
using xtal::MapRenderer;

namespace {

class MapMeshViewRegionTest : public ::testing::Test {
protected:
    qsys::ScenePtr m_pScene;
    qsys::ObjectPtr m_pObj;
    qsys::RendererPtr m_pRend;
    DensityMap *m_pMap;
    MapMeshRenderer *m_pMMR;

    /// 127^3 = 2.05 M cells: above the 1 Mcell budget at stride 1 and
    /// below it at stride 2 (the contour's own default budget is 2 Mcell).
    static constexpr int N = 128;

    void SetUp() override
    {
        m_pScene = qsys::SceneManager::getInstance()->createScene();

        m_pMap = MB_NEW DensityMap();
        xtaltest::setGaussianBlob(m_pMap, N);
        m_pMap->setDetectedMapType(DensityMap::MAPTYPE_EM);

        m_pObj = qsys::ObjectPtr(m_pMap);
        m_pObj->setName("meshviewmap");
        m_pScene->addObject(m_pObj);

        m_pRend = m_pObj->createRenderer("contour");
        m_pMMR = dynamic_cast<MapMeshRenderer *>(m_pRend.get());
        ASSERT_NE(m_pMMR, nullptr);
        ASSERT_EQ(m_pMMR->getEffectiveRegionMode(), MapRenderer::REGION_FULL);
        m_pMMR->setLodBudget(1);
    }

    void TearDown() override
    {
        qsys::SceneManager::getInstance()->destroyScene(m_pScene->getUID());
    }

    /// Generate the contour, which builds the displayed region like a render
    void generate()
    {
        ASSERT_TRUE(m_pMMR->generate(m_pMap, m_pMap));
    }
};

}  // namespace

// The region and its stride become the start index and the sample count
// per axis. Whole block at stride 2: the aligned span of 126 gives 64
// samples. A view box around (64,64,64) clips to nodes 34..94 at stride 1.
TEST_F(MapMeshViewRegionTest, RegionBecomesStartAndSampleCounts)
{
    generate();
    EXPECT_EQ(m_pMMR->getStep(), 2);
    EXPECT_EQ(m_pMMR->getStCol(), 0);
    EXPECT_EQ(m_pMMR->getActCol(), 64);
    EXPECT_EQ(m_pMMR->getActRow(), 64);
    EXPECT_EQ(m_pMMR->getActSec(), 64);
    // the crossing buffers hold the samples (default buffers are 100^3)
    EXPECT_GE(m_pMMR->getColCrsSize(), 64);

    m_pMMR->setViewBox(Vector4D(64, 64, 64), 20.0);
    generate();
    EXPECT_EQ(m_pMMR->getStep(), 1);
    EXPECT_EQ(m_pMMR->getStCol(), 34);
    EXPECT_EQ(m_pMMR->getStRow(), 34);
    EXPECT_EQ(m_pMMR->getStSec(), 34);
    EXPECT_EQ(m_pMMR->getActCol(), 61);
    EXPECT_EQ(m_pMMR->getActRow(), 61);
    EXPECT_EQ(m_pMMR->getActSec(), 61);
}

// An explicit lod stride is honored, and the crossing buffers grow past
// their default of 100 to hold the samples.
TEST_F(MapMeshViewRegionTest, ExplicitStrideAndBufferGrowth)
{
    m_pMMR->setLod(1);
    generate();
    EXPECT_EQ(m_pMMR->getStep(), 1);
    EXPECT_EQ(m_pMMR->getActCol(), N);
    EXPECT_GE(m_pMMR->getColCrsSize(), N);

    m_pMMR->setLod(4);
    generate();
    EXPECT_EQ(m_pMMR->getStep(), 4);
    EXPECT_EQ(m_pMMR->getActCol(), 32);  // aligned span 124 / 4 + 1
}

// Generating the contour records the generated region, so a later view
// update is tested against it: a pan that keeps the (unpadded) view box
// inside does not rebuild; leaving the region does.
TEST_F(MapMeshViewRegionTest, GeneratedRegionDecidesTheNextViewUpdate)
{
    m_pMMR->setViewBox(Vector4D(64, 64, 64), 20.0);
    generate();  // region [34,94], stride 1

    m_pMMR->setViewBox(Vector4D(72, 64, 64), 20.0);   // box [52,92]
    EXPECT_FALSE(m_pMMR->updateViewRegion());

    m_pMMR->setViewBox(Vector4D(90, 64, 64), 20.0);   // box [70,110] > 94
    EXPECT_TRUE(m_pMMR->updateViewRegion());
}

// Box region mode (a crystallographic map) never refines from the view and
// keeps the box range (center +- extent) at stride 1.
TEST_F(MapMeshViewRegionTest, BoxModeIgnoresViewUpdates)
{
    m_pMap->setMapType(DensityMap::MAPTYPE_XTAL);
    ASSERT_EQ(m_pMMR->getEffectiveRegionMode(), MapRenderer::REGION_BOX);
    m_pMMR->setViewBox(Vector4D(64, 64, 64), 20.0);
    EXPECT_FALSE(m_pMMR->updateViewRegion());
    m_pMMR->setUsePBC(false);
    m_pMMR->setCenter(Vector4D(64, 64, 64));
    m_pMMR->setExtent(10.0);
    generate();
    EXPECT_EQ(m_pMMR->getStep(), 1);
    EXPECT_EQ(m_pMMR->getActCol(), 20);
    EXPECT_EQ(m_pMMR->getStCol(), 54);
}

// The level-of-detail properties live on MapRenderer, so every map
// renderer exposes them; the contour keeps its smaller default budget.
// gpu_mapmesh is only registered in OpenGL-enabled builds, so the map's
// own list of compatible renderers decides which types are checked.
TEST_F(MapMeshViewRegionTest, LodPropertiesOnAllMapRenderers)
{
    const std::string compat =
        "," + std::string(m_pObj->searchCompatibleRendererNames().c_str()) + ",";
    const char *types[3] = {"contour", "isosurf", "gpu_mapmesh"};
    const int budgets[3] = {2, 16, 16};
    for (int i = 0; i < 3; ++i) {
        if (compat.find("," + std::string(types[i]) + ",") == std::string::npos) {
            // only the GL-only renderer may be absent from a build
            EXPECT_STREQ(types[i], "gpu_mapmesh");
            continue;
        }
        qsys::RendererPtr pRend = (i == 0) ? m_pRend : m_pObj->createRenderer(types[i]);
        ASSERT_FALSE(pRend.isnull()) << types[i];
        EXPECT_TRUE(pRend->hasProperty("lod")) << types[i];
        EXPECT_TRUE(pRend->hasProperty("lod_budget")) << types[i];
        EXPECT_TRUE(pRend->hasProperty("zoom_refine")) << types[i];
        MapRenderer *pMR = dynamic_cast<MapRenderer *>(pRend.get());
        ASSERT_NE(pMR, nullptr) << types[i];
        if (i > 0) EXPECT_EQ(pMR->getLodBudget(), budgets[i]) << types[i];
        EXPECT_TRUE(pMR->isZoomRefine()) << types[i];
        EXPECT_EQ(pMR->getLod(), MapRenderer::LOD_AUTO) << types[i];
    }
}

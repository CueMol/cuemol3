// -*-Mode: C++;-*-
//
// Regression tests for MapRenderer color-property cache invalidation and for
// the per-renderer default colors declared in the .qif files.
//

#include <gtest/gtest.h>
#include <common.h>
#include <gfx/MolColorRef.hpp>
#include <gfx/SolidColor.hpp>
#include <qsys/RendererEvent.hpp>
#include <qsys/style/StyleFile.hpp>
#include <qsys/style/StyleMgr.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
#include <vector>
#include "xtal/DensityMap.hpp"
#include "xtal/MapSurfRenderer.hpp"
#include "xtal/MapRenderer.hpp"
#include "../surface/qsc_roundtrip_util.hpp"

using xtal::MapRenderer;
using xtal::MapSurfRenderer;

namespace {

// MapSurfRenderer is the concrete renderer used to exercise the shared
// MapRenderer property setters. invalidateDisplayCache() is virtual, so we
// override it to count invocations.
class CountingMapSurfRenderer : public MapSurfRenderer {
public:
    int m_nInvalidates = 0;
    void invalidateDisplayCache() override {
        ++m_nInvalidates;
        MapSurfRenderer::invalidateDisplayCache();
    }
};

}  // namespace

// In the display-list rendering path the color is baked into the cached display
// list, so changing the color property must invalidate the cache. Otherwise the
// stale list is reused and the surface color never updates (rendered gray).
// setColor must behave like its sibling setters (setColorMode etc.).
TEST(MapRendererColorTest, SetColorInvalidatesDisplayCache)
{
    CountingMapSurfRenderer r;
    r.m_nInvalidates = 0;

    gfx::ColorPtr col = gfx::SolidColor::createRGB(1.0, 0.0, 0.0);
    r.setColor(col);

    EXPECT_EQ(r.getColor().get(), col.get());
    EXPECT_GT(r.m_nInvalidates, 0);
}

// Sanity check on a known-correct sibling setter, confirming the test observes
// the right signal.
TEST(MapRendererColorTest, SetColorModeInvalidatesDisplayCache)
{
    CountingMapSurfRenderer r;
    r.m_nInvalidates = 0;

    r.setColorMode(MapRenderer::MAPREND_MULTIGRAD);

    EXPECT_GT(r.m_nInvalidates, 0);
}

namespace {

// The qif default color is only applied through RendererFactory::create()
// (which calls resetAllProps()), so the fixture builds a real scene object and
// asks it for renderers instead of constructing them directly.
class MapDefaultColorTest : public ::testing::Test {
protected:
    qsys::ScenePtr m_pScene;
    qsys::ObjectPtr m_pObj;

    void SetUp() override
    {
        m_pScene = qsys::SceneManager::getInstance()->createScene();

        const int n = 4;
        xtal::DensityMap *pMap = MB_NEW xtal::DensityMap();
        std::vector<float> data((size_t)n * n * n, 0.0f);
        pMap->setMapFloatArray(data.data(), n, n, n, 0, 1, 2);
        pMap->setMapParams(0, 0, 0, n, n, n);
        pMap->setXtalParams(double(n), double(n), double(n), 90.0, 90.0, 90.0);

        m_pObj = qsys::ObjectPtr(pMap);
        m_pObj->setName("colmap");
        m_pScene->addObject(m_pObj);
    }

    void TearDown() override
    {
        qsys::SceneManager::getInstance()->destroyScene(m_pScene->getUID());
    }

    gfx::ColorPtr defaultColorOf(const char *type_name)
    {
        qsys::RendererPtr pRend = m_pObj->createRenderer(type_name);
        MapRenderer *pMR = dynamic_cast<MapRenderer *>(pRend.get());
        if (pMR == NULL) return gfx::ColorPtr();
        return pMR->getColor();
    }
};

}  // namespace

// A filled isosurface in the MapRenderer blue is hard to read, so isosurf
// overrides the inherited default with a neutral light gray. Pins the
// override itself: changing the MapRenderer blue must not move this value.
TEST_F(MapDefaultColorTest, IsosurfDefaultsToLightGray)
{
    gfx::ColorPtr col = defaultColorOf("isosurf");
    ASSERT_FALSE(col.isnull());
    EXPECT_EQ(col->r(), 217);
    EXPECT_EQ(col->g(), 217);
    EXPECT_EQ(col->b(), 217);
}

// The contour mesh keeps the crystallographic blue (2Fo-Fc convention); only
// isosurf was recolored.
TEST_F(MapDefaultColorTest, ContourKeepsTheInheritedBlue)
{
    gfx::ColorPtr col = defaultColorOf("contour");
    ASSERT_FALSE(col.isnull());
    EXPECT_EQ(col->r(), 0);
    EXPECT_EQ(col->g(), 0);
    EXPECT_EQ(col->b(), 255);
}

namespace {

bool isMolCol(const gfx::ColorPtr &col)
{
    return dynamic_cast<gfx::MolColorRef *>(col.get()) != NULL;
}

// defaultcolor is a nopersist alias of color (same storage). The fixture
// drives it the way the GUI does and reloads the renderer the way a scene
// load does (readFrom2 followed by the style re-application).
class MapColorAliasTest : public MapDefaultColorTest,
                          public qsys::RendererEventListener {
protected:
    std::vector<std::string> m_events;

    void rendererChanged(qsys::RendererEvent &ev) override
    {
        if (ev.getType() == qsys::RendererEvent::RNE_PROPCHG)
            m_events.push_back(ev.getDescr().c_str());
    }

    MapRenderer *newIsosurf(qsys::RendererPtr &rpRend)
    {
        rpRend = m_pObj->createRenderer("isosurf");
        return dynamic_cast<MapRenderer *>(rpRend.get());
    }

    // Write pSrc as qsc XML and read it into a fresh isosurf of the scene
    MapRenderer *reload(const qsys::RendererPtr &pSrc, qsys::RendererPtr &rpDst)
    {
        qlib::LDom2Tree tree("renderer");
        pSrc->writeTo2(tree.top());
        const std::string xml = surftest::writeTree(tree);

        qlib::LDom2Tree rtree;
        surftest::parseRawXML(xml, rtree);
        MapRenderer *pDst = newIsosurf(rpDst);
        rpDst->readFrom2(rtree.top());
        rpDst->reapplyStyle();
        return pDst;
    }

    static void ensureDefaultStyles()
    {
        qsys::StyleMgr *pSM = qsys::StyleMgr::getInstance();
        if (pSM->getStyleNode("DefaultHSCPaint", qlib::invalid_uid) == nullptr) {
            // qsys::init() resolves the style dir as %%CONFDIR%%/data/, which
            // does not exist in the source tree, so load the file explicitly
            qsys::StyleFile sfile;
            sfile.loadFile(CUEMOL2_DEFAULT_STYLE_PATH, qlib::invalid_uid);
        }
    }
};

}  // namespace

// The Solid deck writes the molecule color through the alias. The write has to
// reach the qsc as the color property; otherwise a reloaded isosurface falls
// back to the class gray and the molecule coloring is lost.
TEST_F(MapColorAliasTest, AliasWriteSurvivesSaveAndLoad)
{
    qsys::RendererPtr pSrc, pDst;
    MapRenderer *pMR = newIsosurf(pSrc);
    ASSERT_NE(pMR, nullptr);

    ASSERT_TRUE(pSrc->setPropStr("defaultcolor", "$molcol"));
    ASSERT_TRUE(isMolCol(pMR->getColor()));

    MapRenderer *pRe = reload(pSrc, pDst);
    ASSERT_NE(pRe, nullptr);
    EXPECT_TRUE(isMolCol(pRe->getColor()));
}

// A style names the color by the alias (DefaultHSCPaint: defaultcolor="$molcol").
// It has to land on a map renderer as a style value: default-flagged, the
// reset target, restored by the style on load, and not applied over a color
// the user set.
TEST_F(MapColorAliasTest, StyleDefaultColorIsAppliedAndIsResetTarget)
{
    ensureDefaultStyles();
    qsys::RendererPtr pSrc, pDst;
    MapRenderer *pMR = newIsosurf(pSrc);
    ASSERT_NE(pMR, nullptr);

    pSrc->applyStyles("DefaultHSCPaint");
    EXPECT_TRUE(isMolCol(pMR->getColor()));
    EXPECT_TRUE(pSrc->isPropDefault("color"));
    {
        qlib::LVariant dval;
        ASSERT_TRUE(pSrc->getPropDefault("color", dval));
        // a style value comes back as written in the style
        EXPECT_STREQ(dval.toString().c_str(), "$molcol");
    }

    MapRenderer *pRe = reload(pSrc, pDst);
    ASSERT_NE(pRe, nullptr);
    EXPECT_TRUE(isMolCol(pRe->getColor()));

    // a user color wins over the style until it is reset
    ASSERT_TRUE(pSrc->setPropStr("color", "#FF0000"));
    pSrc->reapplyStyle();
    EXPECT_EQ(pMR->getColor()->r(), 255);
    EXPECT_FALSE(isMolCol(pMR->getColor()));
    ASSERT_TRUE(pSrc->resetProperty("color"));
    EXPECT_TRUE(isMolCol(pMR->getColor()));
}

// Undoing an alias write restores the class color and the default flag, and
// reports the change under the name it was written with (the Coloring panel
// refetches on "defaultcolor" events only).
TEST_F(MapColorAliasTest, UndoOfAliasWriteRestoresValueFlagAndEventName)
{
    qsys::RendererPtr pRend;
    MapRenderer *pMR = newIsosurf(pRend);
    ASSERT_NE(pMR, nullptr);
    ASSERT_TRUE(pRend->isPropDefault("color"));

    m_pScene->startUndoTxn("Change default color");
    ASSERT_TRUE(pRend->setPropStr("defaultcolor", "#FF0000"));
    m_pScene->commitUndoTxn();
    EXPECT_FALSE(pRend->isPropDefault("color"));

    pRend->addListener(this);
    ASSERT_TRUE(m_pScene->isUndoable());
    m_pScene->undo(0);
    pRend->removeListener(this);

    EXPECT_EQ(pMR->getColor()->r(), 217);
    EXPECT_EQ(pMR->getColor()->g(), 217);
    EXPECT_TRUE(pRend->isPropDefault("color"));
    ASSERT_EQ(m_events.size(), 1u);
    EXPECT_EQ(m_events[0], "defaultcolor");
}

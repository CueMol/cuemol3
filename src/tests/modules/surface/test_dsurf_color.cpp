// -*-Mode: C++;-*-
//
// Colouring contract of the direct surface renderer (dsurface):
// the potential ramp sampled from a scalar field, which property setters
// invalidate the display cache in which colour mode, and the qsc round trip
// of the colouring targets. The fixtures build a two-carbon molecule and a
// synthetic potential map whose value is the x coordinate, so a vertex's
// colour follows from where it sits.
//

#include <gtest/gtest.h>
#include <common.h>

#include "surface/DirectSurfRenderer.hpp"
#include "../../gfx/mock_display_context.hpp"
#include "surface/ElePotMap.hpp"
#include "qsc_roundtrip_util.hpp"

#include <gfx/DisplayContext.hpp>
#include <gfx/Mesh.hpp>
#include <gfx/SolidColor.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
#include <qsys/RendererFactory.hpp>

#include "molstr/MolCoord.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/ElemSym.hpp"
#include "molstr/ResidIndex.hpp"

#include <algorithm>
#include <map>
#include <random>
#include <utility>
#include <vector>

using qlib::LString;
using qlib::Vector4D;
using gfx::ColorPtr;
using surface::DirectSurfRenderer;

namespace {

/// A few carbons along x; every direct surface renderer surfaces them.
molstr::MolCoordPtr makeMol()
{
    const double pos[2][3] = {{-1.5, 0.0, 0.0}, {1.5, 0.0, 0.0}};
    molstr::MolCoordPtr pMol(MB_NEW molstr::MolCoord());
    for (int i = 0; i < 2; ++i) {
        molstr::MolAtomPtr pAtom(MB_NEW molstr::MolAtom());
        pAtom->setParentUID(pMol->getUID());
        pAtom->setName(LString::format("C%d", i));
        pAtom->setElement(molstr::ElemSym::C);
        pAtom->setChainName("A");
        pAtom->setResIndex(molstr::ResidIndex(1));
        pAtom->setResName("RES");
        pAtom->setPos(Vector4D(pos[i][0], pos[i][1], pos[i][2]));
        pMol->appendAtom(pAtom);
    }
    return pMol;
}

/// A potential map on [-6, 6]^3 whose value at (x, y, z) is x.
qsys::ObjectPtr makeXField()
{
    const int n = 49;
    const double g = 0.25;
    const double org = -6.0;
    std::vector<float> data((size_t)n * n * n, 0.0f);
    // Array3D layout: index = i + (j + k * nrow) * ncol, i along x.
    for (int k = 0; k < n; ++k)
        for (int j = 0; j < n; ++j)
            for (int i = 0; i < n; ++i)
                data[(size_t)i + ((size_t)j + (size_t)k * n) * n] = (float)(org + i * g);
    surface::ElePotMap *pMap = MB_NEW surface::ElePotMap();
    pMap->setMapFloatArray(data.data(), n, n, n, g, g, g, Vector4D(org, org, org));
    pMap->setName("pot");
    return qsys::ObjectPtr(pMap);
}

/// Apply fn to a direct surface renderer as its concrete type (both share the API).
template <class F>
void visitDsurf(const qsys::RendererPtr &pRend, F fn)
{
    if (DirectSurfRenderer *p = dynamic_cast<DirectSurfRenderer *>(pRend.get()))
        fn(*p);
    else
        FAIL() << "not a direct surface renderer";
}

/// Display context that only records the mesh it is handed.
class CaptureDC : public gfx::DisplayContext
{
public:
    std::vector<std::pair<Vector4D, ColorPtr> > m_verts;

    void drawMesh(const gfx::Mesh &mesh) override
    {
        const int nv = mesh.getVertSize();
        for (int i = 0; i < nv; ++i) {
            ColorPtr c;
            mesh.getCol(c, i);
            m_verts.push_back(std::make_pair(mesh.getVertex(i), c));
        }
    }

    bool setCurrent() override { return true; }
    bool isCurrent() const override { return true; }
    bool isFile() const override { return true; }
    void vertex(const Vector4D &) override {}
    void normal(const Vector4D &) override {}
    void color(const ColorPtr &) override {}
    void pushMatrix() override {}
    void popMatrix() override {}
    void multMatrix(const qlib::Matrix4D &) override {}
    void loadMatrix(const qlib::Matrix4D &) override {}
    void setPolygonMode(int) override {}
    void startPoints() override {}
    void startPolygon() override {}
    void startLines() override {}
    void startLineStrip() override {}
    void startTriangles() override {}
    void startTriangleStrip() override {}
    void startTriangleFan() override {}
    void startQuadStrip() override {}
    void startQuads() override {}
    void end() override {}
};

/// Scene + molecule + x-field, with a dsurface renderer.
class DsurfColorFixture : public ::testing::Test
{
protected:
    static constexpr const char *kType = "dsurface";

    qsys::ScenePtr m_pScene;
    molstr::MolCoordPtr m_pMol;
    qsys::RendererPtr m_pRend;

    void SetUp() override
    {
        m_pScene = qsys::SceneManager::getInstance()->createScene();
        m_pScene->addObject(makeXField());
        m_pMol = makeMol();
        m_pMol->setName("mol");
        m_pScene->addObject(m_pMol);
        m_pRend = m_pMol->createRenderer(kType);
        ASSERT_FALSE(m_pRend.isnull());
        // A coarse surface keeps the run short; the test only looks at signs.
        m_pRend->setPropInt("detail", 2);
    }

    void TearDown() override
    {
        if (!m_pScene.isnull()) {
            const qlib::uid_t uid = m_pScene->getUID();
            m_pRend = qsys::RendererPtr();
            m_pMol = molstr::MolCoordPtr();
            m_pScene = qsys::ScenePtr();
            qsys::SceneManager::getInstance()->destroyScene(uid);
        }
    }

    /// Apply fn to the renderer as its concrete type (both share the API).
    template <class F>
    void visit(F fn)
    {
        visitDsurf(m_pRend, fn);
    }

    /// Run the display-list path and collect the coloured vertices.
    void renderInto(CaptureDC &dc)
    {
        visit([&](auto &r) { r.render(&dc); });
    }
};

}  // namespace

// The potential ramp: a vertex below the low stop takes lowcol, above the high
// stop highcol, sampled at the vertex position (ramp_above off).
TEST_F(DsurfColorFixture, PotentialModeColorsBySignOfTheField)
{
    ColorPtr lowcol = gfx::SolidColor::createRGB(1.0, 0.0, 0.0);
    ColorPtr highcol = gfx::SolidColor::createRGB(0.0, 0.0, 1.0);
    m_pRend->setPropStr("colormode", "potential");
    m_pRend->setPropStr("elepot", "pot");
    m_pRend->setPropReal("lowpar", -1.0);
    m_pRend->setPropReal("midpar", 0.0);
    m_pRend->setPropReal("highpar", 1.0);
    visit([&](auto &r) {
        r.setLowCol(lowcol);
        r.setHighCol(highcol);
    });

    CaptureDC dc;
    renderInto(dc);
    ASSERT_GT(dc.m_verts.size(), 0u);

    int nlow = 0, nhigh = 0;
    for (const auto &v : dc.m_verts) {
        const double x = v.first.x();
        if (x < -1.0) {
            EXPECT_EQ(v.second.get(), lowcol.get()) << "x=" << x;
            ++nlow;
        }
        else if (x > 1.0) {
            EXPECT_EQ(v.second.get(), highcol.get()) << "x=" << x;
            ++nhigh;
        }
    }
    EXPECT_GT(nlow, 0);
    EXPECT_GT(nhigh, 0);
}

// Without a resolvable map every vertex keeps the default colour, in both
// scalar modes (each reads its own target name).
TEST_F(DsurfColorFixture, ScalarModeWithoutAMapFallsBackToDefaultColor)
{
    const char *modes[2][2] = {{"potential", "elepot"}, {"multigrad", "color_mapname"}};
    ColorPtr defcol = gfx::SolidColor::createRGB(0.2, 0.4, 0.6);
    visit([&](auto &r) { r.setDefaultColor(defcol); });
    for (const auto &m : modes) {
        m_pRend->setPropStr("colormode", m[0]);
        m_pRend->setPropStr(m[1], "");

        CaptureDC dc;
        renderInto(dc);
        ASSERT_GT(dc.m_verts.size(), 0u) << m[0];
        for (const auto &v : dc.m_verts)
            ASSERT_EQ(v.second.get(), defcol.get()) << m[0];
    }
}

// The colouring targets survive write -> read -> reapplyStyle (a scene load
// resets every property still flagged default): the two scalar modes keep
// their target names in separate storage, the gradient stops are nested
// data, and `target` is a plain persisted string that needs no object
// behind it.
TEST_F(DsurfColorFixture, ColoringTargetsRoundTrip)
{
    qsys::RendererFactory *pRF = qsys::RendererFactory::getInstance();
    qsys::RendererPtr pSrc = pRF->create(kType);
    ASSERT_FALSE(pSrc.isnull());
    pSrc->setPropStr("colormode", "multigrad");
    pSrc->setPropStr("color_mapname", "my_map.cif");
    pSrc->setPropStr("target", "some_mol");
    pSrc->setPropReal("lowpar", -3.0);
    visitDsurf(pSrc, [](auto &r) {
        r.getMultiGrad()->insert(-1.0, gfx::SolidColor::createRGB(1.0, 0.0, 0.0));
        r.getMultiGrad()->insert(1.0, gfx::SolidColor::createRGB(0.0, 0.0, 1.0));
    });

    qsys::RendererPtr pOut = surftest::roundTrip(pRF, kType, pSrc);
    visitDsurf(pOut, [](auto &r) {
        EXPECT_EQ(r.getColorMode(), (int)r.DS_MULTIGRAD);
        EXPECT_TRUE(r.getColorMapName().equals("my_map.cif")) << r.getColorMapName().c_str();
        EXPECT_TRUE(r.getTgtElePotName().isEmpty()) << r.getTgtElePotName().c_str();
        EXPECT_TRUE(r.getTgtObjName().equals("some_mol")) << r.getTgtObjName().c_str();
        EXPECT_DOUBLE_EQ(r.getLowPar(), -3.0);
        ASSERT_FALSE(r.getMultiGrad().isnull());
        EXPECT_EQ(r.getMultiGrad()->getSize(), 2);
    });

    // the potential target, with the multigrad one now unset in the file
    pSrc->setPropStr("colormode", "potential");
    pSrc->setPropStr("color_mapname", "");
    pSrc->setPropStr("elepot", "my_pot.dx");
    pOut = surftest::roundTrip(pRF, kType, pSrc);
    visitDsurf(pOut, [](auto &r) {
        EXPECT_EQ(r.getColorMode(), (int)r.DS_SCAPOT);
        EXPECT_TRUE(r.getTgtElePotName().equals("my_pot.dx")) << r.getTgtElePotName().c_str();
        EXPECT_TRUE(r.getColorMapName().isEmpty()) << r.getColorMapName().c_str();
    });
}

// A legacy qsc (UXP-era attributes, incl. the never-read `target`) loads.
TEST_F(DsurfColorFixture, LegacyPotentialQscLoads)
{
    const LString xml = LString::format(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n"
        "<renderer type=\"%s\" colormode=\"potential\" elepot=\"my_pot.dx\" "
        "group=\"\" name=\"surf1\" sel=\"*\" target=\"mol\" highpar=\"5\">\n"
        "<coloring type=\"CPKColoring\"/>\n"
        "</renderer>\n",
        kType);
    qsys::RendererFactory *pRF = qsys::RendererFactory::getInstance();
    qsys::RendererPtr pOut = surftest::loadFromXML(pRF, kType, xml.c_str());
    visitDsurf(pOut, [](auto &r) {
        EXPECT_EQ(r.getColorMode(), (int)r.DS_SCAPOT);
        EXPECT_TRUE(r.getTgtElePotName().equals("my_pot.dx")) << r.getTgtElePotName().c_str();
        EXPECT_DOUBLE_EQ(r.getHighPar(), 5.0);
    });
}

// Multi-gradient: stops at -1 (red) and 1 (blue) on the x field.
TEST_F(DsurfColorFixture, MultigradModeColorsBySignOfTheField)
{
    m_pRend->setPropStr("colormode", "multigrad");
    m_pRend->setPropStr("color_mapname", "pot");
    visit([&](auto &r) {
        r.getMultiGrad()->insert(-1.0, gfx::SolidColor::createRGB(1.0, 0.0, 0.0));
        r.getMultiGrad()->insert(1.0, gfx::SolidColor::createRGB(0.0, 0.0, 1.0));
    });

    CaptureDC dc;
    renderInto(dc);
    ASSERT_GT(dc.m_verts.size(), 0u);

    int nlow = 0, nhigh = 0;
    for (const auto &v : dc.m_verts) {
        const double x = v.first.x();
        ASSERT_FALSE(v.second.isnull());
        if (x < -1.0) {
            EXPECT_GT(v.second->fr(), v.second->fb()) << "x=" << x;
            ++nlow;
        }
        else if (x > 1.0) {
            EXPECT_GT(v.second->fb(), v.second->fr()) << "x=" << x;
            ++nhigh;
        }
    }
    EXPECT_GT(nlow, 0);
    EXPECT_GT(nhigh, 0);
}

// ramp_above moves the sample point ramp_value along the normal: the colours
// change with a non-zero offset and are unchanged with a zero one. (Where
// the offset points is pinned on ScalarColorSupport::samplePos.)
TEST_F(DsurfColorFixture, RampAboveSamplesAlongTheNormal)
{
    m_pRend->setPropStr("colormode", "potential");
    m_pRend->setPropStr("elepot", "pot");
    m_pRend->setPropReal("lowpar", -1.0);
    m_pRend->setPropReal("midpar", 0.0);
    m_pRend->setPropReal("highpar", 1.0);

    const qlib::uid_t sid = m_pScene->getUID();
    auto devCodes = [&]() {
        CaptureDC dc;
        renderInto(dc);
        std::vector<quint32> codes;
        for (const auto &v : dc.m_verts) codes.push_back(v.second->getDevCode(sid));
        return codes;
    };
    auto countDiff = [](const std::vector<quint32> &a, const std::vector<quint32> &b) {
        int n = 0;
        for (size_t i = 0; i < a.size(); ++i)
            if (a[i] != b[i]) ++n;
        return n;
    };

    const std::vector<quint32> off = devCodes();
    ASSERT_GT(off.size(), 0u);

    m_pRend->setPropBool("ramp_above", true);
    m_pRend->setPropReal("ramp_value", 2.0);
    const std::vector<quint32> on = devCodes();
    ASSERT_EQ(on.size(), off.size()) << "same mesh, only colours change";
    EXPECT_GT(countDiff(off, on), 0);

    m_pRend->setPropReal("ramp_value", 0.0);
    const std::vector<quint32> zero = devCodes();
    ASSERT_EQ(zero.size(), off.size());
    EXPECT_EQ(countDiff(off, zero), 0);
}

// --- the GPU colour pass and the display-list pass agree ---

namespace {

class ProbeDsurf : public DirectSurfRenderer
{
public:
    using DirectSurfRenderer::computeShownColors;
    using DirectSurfRenderer::ensureMeshCache;
    using DirectSurfRenderer::getTrigGpuPrim;
    using DirectSurfRenderer::m_faces;
    using DirectSurfRenderer::m_verts;
};

class DsurfPathsFixture : public ::testing::Test
{
protected:
    qsys::ScenePtr m_pScene;
    molstr::MolCoordPtr m_pMol;
    qsys::RendererPtr m_pRend;
    ProbeDsurf *m_pProbe = nullptr;

    void SetUp() override
    {
        m_pScene = qsys::SceneManager::getInstance()->createScene();
        m_pScene->addObject(makeXField());
        m_pMol = makeMol();
        m_pMol->setName("mol");
        m_pScene->addObject(m_pMol);
        m_pProbe = MB_NEW ProbeDsurf();
        m_pRend = qsys::RendererPtr(m_pProbe);
        m_pProbe->resetAllProps();
        m_pMol->attachRenderer(m_pRend);
        m_pProbe->setDetail(2);
    }

    void TearDown() override
    {
        if (!m_pScene.isnull()) {
            const qlib::uid_t uid = m_pScene->getUID();
            m_pRend = qsys::RendererPtr();
            m_pMol = molstr::MolCoordPtr();
            m_pScene = qsys::ScenePtr();
            qsys::SceneManager::getInstance()->destroyScene(uid);
        }
    }

    /// Every shown vertex gets the same device colour from both passes.
    void expectPathsAgree(const char *what)
    {
        CaptureDC dc;
        m_pProbe->render(&dc);

        std::vector<int> vidmap;
        std::vector<quint32> vcol;
        const int nshown = m_pProbe->computeShownColors(vidmap, vcol);
        ASSERT_GT(nshown, 0) << what;
        ASSERT_EQ((size_t)nshown, dc.m_verts.size()) << what;

        const qlib::uid_t sid = m_pScene->getUID();
        for (size_t i = 0; i < vidmap.size(); ++i) {
            if (vidmap[i] < 0) continue;
            EXPECT_EQ(dc.m_verts[vidmap[i]].second->getDevCode(sid), vcol[i])
                << what << ", vertex " << i;
        }
    }
};

}  // namespace

TEST_F(DsurfPathsFixture, GpuAndDisplayListColorsAgree)
{
    expectPathsAgree("molecule");

    m_pProbe->setColorMode(DirectSurfRenderer::DS_SCAPOT);
    m_pProbe->setTgtElePotName("pot");
    m_pProbe->setLowPar(-1.0);
    m_pProbe->setMidPar(0.0);
    m_pProbe->setHighPar(1.0);
    expectPathsAgree("potential");

    m_pProbe->setTgtElePotName("");
    expectPathsAgree("potential without a map");
}

// --- cache invalidation of the scalar colouring setters ---

namespace {

template <class R>
class Counting : public R
{
public:
    int m_nInvalidates = 0;
    void invalidateDisplayCache() override
    {
        ++m_nInvalidates;
        R::invalidateDisplayCache();
    }
};

template <class R>
void runRampSetters(R &r)
{
    r.setLowPar(-2.0);
    r.setMidPar(0.5);
    r.setHighPar(2.0);
    r.setLowCol(gfx::SolidColor::createRGB(1.0, 0.0, 0.0));
    r.setMidCol(gfx::SolidColor::createRGB(0.0, 1.0, 0.0));
    r.setHighCol(gfx::SolidColor::createRGB(0.0, 0.0, 1.0));
    r.setRampAbove(true);
    r.setRampValue(2.0);
}

}  // namespace

// dsurface redraws a scalar colouring change only in a scalar mode: the ramp
// setters in potential mode; the same setters (ramp_above / ramp_value apply
// there), the map name and the gradient stops (a nested property change) in
// multigrad mode; nothing in molecule mode.
TEST(DsurfRampSetters, ScalarSettersInvalidateOnlyInTheModeThatDrawsThem)
{
    typedef DirectSurfRenderer R;
    Counting<R> r;
    r.setColorMode(R::DS_SCAPOT);
    r.m_nInvalidates = 0;
    runRampSetters(r);
    EXPECT_EQ(r.m_nInvalidates, 8) << "each ramp setter redraws in potential mode";

    r.setColorMode(R::DS_MULTIGRAD);
    r.m_nInvalidates = 0;
    runRampSetters(r);
    EXPECT_EQ(r.m_nInvalidates, 8) << "ramp_above / ramp_value apply in multigrad mode too";

    r.m_nInvalidates = 0;
    r.setColorMapName("map1");
    EXPECT_EQ(r.m_nInvalidates, 1);

    r.m_nInvalidates = 0;
    r.getMultiGrad()->setNodesJSON(
        "[{\"value\":0.0,\"color\":\"#FF0000\"},{\"value\":1.0,\"color\":\"#0000FF\"}]");
    EXPECT_GE(r.m_nInvalidates, 1) << "multi_grad edits recolour in multigrad mode";

    r.setColorMode(R::DS_MOLFANC);
    r.m_nInvalidates = 0;
    runRampSetters(r);
    r.setColorMapName("map2");
    r.getMultiGrad()->setNodesJSON("[{\"value\":0.5,\"color\":\"#00FF00\"}]");
    EXPECT_EQ(r.m_nInvalidates, 0) << "nothing to recolour in molecule mode";
}

// --- the surfalgor algorithms and the dsurf2 type-name alias ---

namespace {

/// Scene + molecule with a probe renderer, for the mesh-level tests.
class DsurfAlgorFixture : public ::testing::TestWithParam<const char *>
{
protected:
    qsys::ScenePtr m_pScene;
    molstr::MolCoordPtr m_pMol;
    qsys::RendererPtr m_pRend;
    ProbeDsurf *m_pProbe = nullptr;

    void SetUp() override
    {
        m_pScene = qsys::SceneManager::getInstance()->createScene();
        m_pMol = makeMol();
        m_pMol->setName("mol");
        m_pScene->addObject(m_pMol);
        m_pProbe = MB_NEW ProbeDsurf();
        m_pRend = qsys::RendererPtr(m_pProbe);
        m_pProbe->resetAllProps();
        m_pMol->attachRenderer(m_pRend);
        // A coarse surface keeps the run short.
        m_pRend->setPropInt("detail", 2);
    }

    void TearDown() override
    {
        if (!m_pScene.isnull()) {
            const qlib::uid_t uid = m_pScene->getUID();
            m_pRend = qsys::RendererPtr();
            m_pMol = molstr::MolCoordPtr();
            m_pScene = qsys::ScenePtr();
            qsys::SceneManager::getInstance()->destroyScene(uid);
        }
    }
};

}  // namespace

// Every algorithm produces a mesh whose vertices name a real atom of the
// client molecule: that is the contract the molecule-mode colouring and the
// showsel filtering read (MSVert::info). The mesh is closed (every edge
// belongs to exactly two faces): the slab cap counts the surface by parity
// and needs that. An algorithm unavailable in this build falls back to
// another one without rewriting the property.
TEST_P(DsurfAlgorFixture, BuildsAMeshWhoseVerticesNameRealAtoms)
{
    m_pRend->setPropStr("surfalgor", GetParam());
    const int nAlgor = m_pProbe->getSurfAlgor();
    m_pProbe->ensureMeshCache();

    const int nverts = m_pProbe->m_verts.size();
    ASSERT_GT(nverts, 0) << GetParam();

    for (int i = 0; i < nverts; ++i) {
        const quint32 info = m_pProbe->m_verts[i].info;
        ASSERT_FALSE(m_pMol->getAtom((int) info).isnull())
            << GetParam() << ", vertex " << i << " info=" << info;
    }

    std::map<std::pair<quint32, quint32>, int> edges;
    for (int i = 0; i < (int) m_pProbe->m_faces.size(); ++i) {
        const surface::MSFace &f = m_pProbe->m_faces[i];
        const quint32 v[3] = {f.id1, f.id2, f.id3};
        for (int k = 0; k < 3; ++k) {
            const quint32 p = v[k], q = v[(k + 1) % 3];
            ++edges[std::make_pair(std::min(p, q), std::max(p, q))];
        }
    }
    ASSERT_GT(edges.size(), 0u) << GetParam();
    size_t nOpen = 0;
    for (const auto &e : edges)
        if (e.second != 2) ++nOpen;
    EXPECT_EQ(nOpen, 0u) << GetParam() << ": edges not shared by exactly two faces";

    // A fallback builds with another algorithm but never rewrites the choice.
    EXPECT_EQ(m_pProbe->getSurfAlgor(), nAlgor) << GetParam();
}

// Only the first conformation is surfaced (no alternate location, or 'A'), as
// MolSurfObj does: alternates often sit on the same coordinates, which MeshMS
// handles orders of magnitude slower. A 'B' copy of C1 placed where it would
// bulge the surface must own no vertex.
TEST_P(DsurfAlgorFixture, AlternateConformationsAreNotSurfaced)
{
    molstr::MolAtomPtr pAlt(MB_NEW molstr::MolAtom());
    pAlt->setParentUID(m_pMol->getUID());
    pAlt->setName("C1");
    pAlt->setConfID('B');
    pAlt->setElement(molstr::ElemSym::C);
    pAlt->setChainName("A");
    pAlt->setResIndex(molstr::ResidIndex(1));
    pAlt->setResName("RES");
    pAlt->setPos(Vector4D(1.5, 2.5, 0.0));
    const int altId = m_pMol->appendAtom(pAlt);
    ASSERT_GE(altId, 0);

    m_pRend->setPropStr("surfalgor", GetParam());
    m_pProbe->ensureMeshCache();

    const int nverts = m_pProbe->m_verts.size();
    ASSERT_GT(nverts, 0) << GetParam();
    for (int i = 0; i < nverts; ++i) {
        ASSERT_NE((int) m_pProbe->m_verts[i].info, altId)
            << GetParam() << ", vertex " << i;
    }
}

INSTANTIATE_TEST_SUITE_P(SurfAlgors, DsurfAlgorFixture,
                         ::testing::Values("edtsurf", "distfield", "meshms"));

// dsurf2 was a separate renderer type before the distance-field surface became
// an algorithm of dsurface. A scene saved then loads as a dsurface built the
// same way, and is written back under the new type name.
TEST(DsurfAlias, LegacyDsurf2SceneLoadsAsDistfieldDsurface)
{
    const char *xml =
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n"
        "<renderer type=\"dsurf2\" name=\"surf1\" sel=\"*\" detail=\"2\">\n"
        "<coloring type=\"CPKColoring\"/>\n"
        "</renderer>\n";

    qsys::RendererFactory *pRF = qsys::RendererFactory::getInstance();
    qsys::RendererPtr pOut = surftest::loadFromXML(pRF, "dsurf2", xml);
    ASSERT_FALSE(pOut.isnull());

    DirectSurfRenderer *p = dynamic_cast<DirectSurfRenderer *>(pOut.get());
    ASSERT_NE(p, nullptr);
    EXPECT_STREQ(p->getTypeName(), "dsurface");
    EXPECT_EQ(p->getSurfAlgor(), (int) DirectSurfRenderer::DS_DISTFIELD);
    // Not default any more, so reapplyStyle() kept it and saving writes it out.
    EXPECT_FALSE(pOut->isPropDefault("surfalgor"));
    EXPECT_EQ(p->getDetail(), 2) << "the legacy attributes still load";
}

// --- GPU pick: the surface names its vertices after their owning atoms ---

// A click or hover on the surface reports the atom the patch belongs to:
// the fill draw mode uploads MSVert::info as each vertex's hit name, and
// only the fill mode is pickable (the display-list modes cannot name).
TEST_F(DsurfPathsFixture, GpuMeshCarriesAtomIdsAsHitNames)
{
    MockDisplayContext dc;
    ASSERT_TRUE(m_pProbe->isPickSupported());
    m_pProbe->display(&dc);

    std::vector<int> vidmap;
    std::vector<quint32> vcol;
    const int nshown = m_pProbe->computeShownColors(vidmap, vcol);
    ASSERT_GT(nshown, 0);

    const gfx::TrigGpuPrim &prim = m_pProbe->getTrigGpuPrim();
    ASSERT_EQ(prim.getVertexSize(), nshown);
    for (size_t i = 0; i < vidmap.size(); ++i) {
        if (vidmap[i] < 0) continue;
        EXPECT_EQ(prim.getHitName(vidmap[i]),
                  gfx::encodeHitName((int) m_pProbe->m_verts[i].info))
            << "vertex " << i;
    }

    m_pProbe->setDrawMode(DirectSurfRenderer::SFDRAW_LINE);
    EXPECT_FALSE(m_pProbe->isPickSupported());
}

namespace {

/// Exposes the atom grid of the surface mode slab cap
class ProbeCapGrid : public DirectSurfRenderer
{
public:
    using DirectSurfRenderer::CapAtomGrid;
    using DirectSurfRenderer::SurfAtom;
};

}  // namespace

// The surface mode slab cap colours a point by the atom the surface builders
// would name its owner: the least |p - c| - r, not the nearest centre. The
// cell grid search must find the same atom as a search over every atom, for
// points inside, near and beyond the atoms, and give none beyond maxd.
TEST(DsurfCapAtomGrid, NearestMatchesBruteForce)
{
    std::mt19937 rng(11);
    std::uniform_real_distribution<double> upos(-15.0, 15.0), urad(1.0, 2.2);
    std::vector<ProbeCapGrid::SurfAtom> atoms(300);
    for (int i = 0; i < (int) atoms.size(); ++i) {
        atoms[i].pos = Vector4D(upos(rng), upos(rng), upos(rng));
        atoms[i].rad = urad(rng);
        atoms[i].radIdx = 0;
        atoms[i].aid = 1000 + i;
    }
    const std::vector<ProbeCapGrid::SurfAtom> all(atoms);
    ProbeCapGrid::CapAtomGrid grid;
    grid.build(std::move(atoms));

    const double maxd = 6.0;
    std::uniform_real_distribution<double> uq(-25.0, 25.0);
    int nFound = 0;
    for (int k = 0; k < 2000; ++k) {
        const Vector4D p(uq(rng), uq(rng), uq(rng));
        double best = maxd;
        int want = -1;
        for (const auto &a : all) {
            const double d = (p - a.pos).length() - a.rad;
            if (d < best) {
                best = d;
                want = a.aid;
            }
        }
        ASSERT_EQ(grid.nearest(p, maxd), want) << "at " << p.x() << " " << p.y() << " " << p.z();
        if (want >= 0) ++nFound;
    }
    EXPECT_GT(nFound, 500);
}

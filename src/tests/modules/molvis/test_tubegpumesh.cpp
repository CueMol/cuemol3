// -*-Mode: C++;-*-
//
// GPU mesh of the tube-like renderers (TubeMeshBuilder / TubeGpuSupport):
// an "atomsMoved" event rewrites the mesh in the GPU primitive in place,
// keeping its topology, and the result equals a fresh build.
//

#include <gtest/gtest.h>
#include <common.h>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
#include <qsys/ObjectEvent.hpp>
#include <qlib/StringStream.hpp>
#include <qlib/LPropEvent.hpp>
#include <qlib/LVariant.hpp>
#include <gfx/TrigGpuPrim.hpp>
#include "tests/gfx/mock_display_context.hpp"
#include "molvis/TubeGpuSupport.hpp"
#include "molvis/TubeMeshBuilder.hpp"
#include "molvis/NARenderer.hpp"
#include "molvis/RibbonRenderer.hpp"
#include "molvis/Ribbon2Renderer.hpp"
#include "molvis/TubeRenderer.hpp"
#include "molvis/TubeSection.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/RampScalar.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/MolResidue.hpp"
#include "molstr/MainChainRenderer.hpp"
#include "molstr/ResidIndex.hpp"
#include "molstr/PDBFileReader.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <functional>
#include <cstdio>
#include <map>
#include <tuple>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>

using molstr::MolCoord;
using molstr::MolCoordPtr;
using molvis::TubeGpuSupport;
using molvis::TubeMeshBuilder;
using qlib::Vector4D;

namespace {

/// Vertex data of a GPU primitive
struct PrimSnapshot
{
    std::vector<float> geom;             // position and normal
    std::vector<qlib::quint32> col, name;
    int nfaces = 0;

    explicit PrimSnapshot(const gfx::TrigGpuPrim &prim) : nfaces(prim.getFaceSize())
    {
        for (int i = 0; i < prim.getVertexSize(); ++i) {
            const Vector4D v = prim.getVertex(i), n = prim.getNormal(i);
            geom.insert(geom.end(), {float(v.x()), float(v.y()), float(v.z()), float(n.x()),
                                     float(n.y()), float(n.z())});
            col.push_back(prim.getColorRGBA(i));
            name.push_back(prim.getHitName(i));
        }
    }
};

/// The triangles of a GPU primitive as drawn: per face corner, the position,
/// normal, color and hit name of its vertex (independent of how the vertices
/// are shared)
std::vector<float> triangleSoup(const gfx::TrigGpuPrim &prim)
{
    std::vector<float> soup;
    for (int f = 0; f < prim.getFaceSize(); ++f) {
        int iv[3];
        prim.getFace(f, iv[0], iv[1], iv[2]);
        for (int i : iv) {
            const Vector4D v = prim.getVertex(i), n = prim.getNormal(i);
            soup.insert(soup.end(), {float(v.x()), float(v.y()), float(v.z()), float(n.x()),
                                     float(n.y()), float(n.z()), float(prim.getColorRGBA(i)),
                                     float(prim.getHitName(i))});
        }
    }
    return soup;
}

/// Ring sharing of TubeMeshBuilder switched for the lifetime of the object
struct RingSharing
{
    explicit RingSharing(bool b) { TubeMeshBuilder::setRingSharing(b); }
    ~RingSharing() { TubeMeshBuilder::setRingSharing(true); }
};

/// Mesh of a tube-like renderer, drawn (built or updated) into its primitive
PrimSnapshot drawnMesh(qsys::RendererPtr pR, MockDisplayContext &dc)
{
    pR->display(&dc);
    return PrimSnapshot(dynamic_cast<TubeGpuSupport *>(pR.get())->tubeGpuPrim());
}

int lastPass(qsys::RendererPtr pR)
{
    return dynamic_cast<TubeGpuSupport *>(pR.get())->tubeGpuLastPass();
}

MolCoordPtr loadPDB(const char *fname, qsys::ScenePtr pScene, const char *name)
{
    std::ifstream ifs(std::string(CUEMOL2_TEST_DATA_DIR) + "/" + fname);
    EXPECT_TRUE(ifs.good());
    std::stringstream ss;
    ss << ifs.rdbuf();
    const std::string pdb = ss.str();

    molstr::PDBFileReader reader;
    qlib::StrInStream ins(pdb.c_str(), static_cast<int>(pdb.size()));
    MolCoordPtr pMol(reader.load(ins));
    pMol->setName(name);
    pScene->addObject(pMol);
    return pMol;
}

/// Move every atom a little (different directions per atom)
void moveAtoms(MolCoordPtr pMol)
{
    for (auto it = pMol->beginAtom(); it != pMol->endAtom(); ++it) {
        const double a = double(it->first);
        it->second->setPos(it->second->getPos() +
                           Vector4D(0.3 * std::sin(a), 0.3 * std::cos(a), 0.1));
    }
    pMol->fireAtomsMoved();
}

class TubeGpuMeshTest : public ::testing::TestWithParam<const char *>
{
protected:
    qsys::ScenePtr m_scene;
    MolCoordPtr m_mol;
    MockDisplayContext m_dc;

    void SetUp() override
    {
        // 1CRN: helices and a sheet, so ribbon/cartoon draw junctions and arrows
        m_scene = qsys::SceneManager::getInstance()->createScene();
        m_mol = loadPDB("1CRN.pdb", m_scene, "crn");

        // The test environment has no topology files to link the residues:
        // link the chain (A1-A46) as one segment
        for (int i = 1; i < 46; ++i) {
            m_mol->getResidue("A", molstr::ResidIndex(i))
                ->setLinkNext(m_mol->getResidue("A", molstr::ResidIndex(i + 1)));
        }
    }

    void TearDown() override
    {
        const qlib::uid_t uid = m_scene->getUID();
        m_mol = MolCoordPtr();
        m_scene = qsys::ScenePtr();
        qsys::SceneManager::getInstance()->destroyScene(uid);
    }

    /// type: a renderer type name, or "cartoon-ribhelix" (cartoon with
    /// ribbon-shaped helices)
    qsys::RendererPtr newRenderer(const char *type)
    {
        const bool bRibHelix = std::string(type) == "cartoon-ribhelix";
        qsys::RendererPtr pR = m_mol->createRenderer(bRibHelix ? "cartoon" : type);
        // (the default style that sets the pivot is not loaded in the tests)
        dynamic_cast<molstr::MainChainRenderer *>(pR.get())->setPivAtomName("CA");
        if (bRibHelix) pR->setPropBool("helix_ribbon", true);
        return pR;
    }
};

}  // namespace

// An atom move rewrites the vertices in place, chunk by chunk (in parallel;
// a segment for tube and ribbon, a helix / sheet / coil element for cartoon),
// keeping the topology, hit names and colors, and gives the same mesh as a
// fresh build from the moved atoms (no stale position-derived cache such as
// the spline coeffs or the cartoon's element splines).
TEST_P(TubeGpuMeshTest, AtomsMovedUpdatesMeshInPlace)
{
    const std::string type = GetParam();
    qsys::RendererPtr pRend = newRenderer(type.c_str());
    const PrimSnapshot built = drawnMesh(pRend, m_dc);
    ASSERT_GT(built.geom.size(), 0u);

    moveAtoms(m_mol);
    const PrimSnapshot updated = drawnMesh(pRend, m_dc);
    EXPECT_EQ(lastPass(pRend), TubeGpuSupport::TG_PASS_CHUNKED);
    EXPECT_EQ(updated.nfaces, built.nfaces);
    EXPECT_EQ(updated.name, built.name);
    EXPECT_EQ(updated.col, built.col);
    EXPECT_NE(updated.geom, built.geom);

    const PrimSnapshot rebuilt = drawnMesh(newRenderer(type.c_str()), m_dc);
    EXPECT_EQ(rebuilt.geom, updated.geom);
    EXPECT_EQ(rebuilt.name, updated.name);
}

// Ring bands (tube and ribbon draw each ring of section vertices once and
// connect it to the previous one by index) give exactly the triangles of the
// strips that hold every ring twice, in a fresh build and after an in-place
// update, with fewer vertices.
TEST_P(TubeGpuMeshTest, RingBandsKeepTheTriangles)
{
    const std::string type = GetParam();
    auto build = [&](bool bShare) {
        RingSharing rs(bShare);
        qsys::RendererPtr pR = newRenderer(type.c_str());
        pR->display(&m_dc);
        return pR;
    };
    auto prim = [](qsys::RendererPtr pR) -> const gfx::TrigGpuPrim & {
        return dynamic_cast<TubeGpuSupport *>(pR.get())->tubeGpuPrim();
    };

    qsys::RendererPtr pShared = build(true);
    const int nShared = prim(pShared).getVertexSize();
    {
        qsys::RendererPtr pStrips = build(false);
        EXPECT_EQ(triangleSoup(prim(pShared)), triangleSoup(prim(pStrips)));
        const int nStrips = prim(pStrips).getVertexSize();
        if (type == "tube" || type == "ribbon")
            EXPECT_LT(nShared, nStrips * 3 / 4);
        else
            EXPECT_EQ(nShared, nStrips);  // cartoon draws no ring bands
    }

    moveAtoms(m_mol);
    pShared->display(&m_dc);
    EXPECT_EQ(lastPass(pShared), TubeGpuSupport::TG_PASS_CHUNKED);
    EXPECT_EQ(prim(pShared).getVertexSize(), nShared);
    EXPECT_EQ(triangleSoup(prim(pShared)), triangleSoup(prim(build(false))));
}

// The chunked update runs its chunks in parallel only for a mesh of at least
// TubeGpuSupport::getParallelMinVerts() vertices; a smaller one is updated on
// the calling thread, with the same result.
TEST_F(TubeGpuMeshTest, SmallMeshUpdatesSerially)
{
    struct MinVerts
    {
        explicit MinVerts(int n) { TubeGpuSupport::setParallelMinVerts(n); }
        ~MinVerts()
        {
            TubeGpuSupport::setParallelMinVerts(
                TubeGpuSupport::TG_DEFAULT_PARALLEL_MIN_VERTS);
        }
    };
    auto updated = [&](int nMinVerts, bool bParallel) {
        MinVerts mv(nMinVerts);
        qsys::RendererPtr pR = newRenderer("ribbon");
        drawnMesh(pR, m_dc);
        moveAtoms(m_mol);
        const PrimSnapshot snap = drawnMesh(pR, m_dc);
        EXPECT_EQ(lastPass(pR), TubeGpuSupport::TG_PASS_CHUNKED);
        EXPECT_EQ(dynamic_cast<TubeGpuSupport *>(pR.get())->tubeGpuLastParallel(), bParallel);
        return snap;
    };
    // 1CRN is far below the default threshold (the serial result is checked
    // against a fresh build in AtomsMovedUpdatesMeshInPlace)
    updated(TubeGpuSupport::TG_DEFAULT_PARALLEL_MIN_VERTS, false);
    const PrimSnapshot parallel = updated(0, true);
    EXPECT_EQ(parallel.geom, drawnMesh(newRenderer("ribbon"), m_dc).geom);
}

// A mesh whose vertex buffer would exceed the buffer limit of the display
// context is not allocated nor drawn (instead of failing the allocation, which
// stops the Electron process), and a coordinate update does not rebuild it.
TEST_F(TubeGpuMeshTest, TooLargeMeshIsNotDrawn)
{
    struct MaxBytes
    {
        explicit MaxBytes(size_t n) { TubeGpuSupport::setMaxBufferBytes(n); }
        ~MaxBytes() { TubeGpuSupport::setMaxBufferBytes(0); }
    };
    MaxBytes mb(1024);  // 36 vertices, far below the 1CRN ribbon
    qsys::RendererPtr pR = newRenderer("ribbon");
    pR->display(&m_dc);
    auto *pS = dynamic_cast<TubeGpuSupport *>(pR.get());
    EXPECT_TRUE(pS->tubeGpuIsTooLarge());
    EXPECT_EQ(lastPass(pR), TubeGpuSupport::TG_PASS_TOO_LARGE);
    EXPECT_EQ(pS->tubeGpuPrim().getVertexSize(), 0);

    moveAtoms(m_mol);
    pR->display(&m_dc);
    EXPECT_TRUE(pS->tubeGpuIsTooLarge());
    EXPECT_NE(lastPass(pR), TubeGpuSupport::TG_PASS_BUILD);
    EXPECT_NE(lastPass(pR), TubeGpuSupport::TG_PASS_TOO_LARGE);
}

// A coloring change updates only the colors in place (no rebuild), also for
// a coloring property whose name could match the renderer's own properties.
TEST_P(TubeGpuMeshTest, ColoringChangeUpdatesColorsInPlace)
{
    qsys::RendererPtr pRend = newRenderer(GetParam());
    drawnMesh(pRend, m_dc);

    qlib::LPropEvent ev("helix");
    ev.setParentName("coloring");
    pRend->propChanged(ev);
    drawnMesh(pRend, m_dc);
    EXPECT_EQ(lastPass(pRend), TubeGpuSupport::TG_PASS_SERIAL);
}

// The pivot atom of each residue is cached: a pivot name change and a
// topology change drop the cache, an atom move does not need to.
TEST_F(TubeGpuMeshTest, PivotCacheFollowsNameAndTopology)
{
    qsys::RendererPtr pRend = m_mol->createRenderer("tube");
    auto *pMC = dynamic_cast<molstr::MainChainRenderer *>(pRend.get());
    ASSERT_NE(pMC, nullptr);
    molstr::MolResiduePtr pRes = m_mol->getResidue("A", molstr::ResidIndex(5));
    ASSERT_FALSE(pRes.isnull());

    pMC->setPivAtomName("CA");
    EXPECT_TRUE(pMC->getPivotAtom(pRes)->getName().equals("CA"));
    pMC->setPivAtomName("CB");
    molstr::MolAtomPtr pCB = pMC->getPivotAtom(pRes);
    ASSERT_TRUE(pCB->getName().equals("CB"));

    m_mol->removeAtom(pCB->getID());
    m_mol->fireTopologyChanged();
    molstr::MolAtomPtr pPiv = pMC->getPivotAtom(pRes);
    EXPECT_TRUE(pPiv.isnull() || !pPiv->getName().equals("CB"));
}

// The topology part of the spline coeffs (segments, per-residue smoothing
// weights and sheet atoms) is kept across atom moves, and rebuilt when the
// secondary structure or the smoothing changes.
TEST_F(TubeGpuMeshTest, SplineTopologyRebuiltOnSecondaryAndSmoothing)
{
    auto newRibbon = [this](double dHelixSmo) {
        qsys::RendererPtr pR = newRenderer("ribbon");
        dynamic_cast<molvis::RibbonRenderer *>(pR.get())->setHelixSmooth(dHelixSmo);
        return pR;
    };

    qsys::RendererPtr pRend = newRibbon(0.0);
    const PrimSnapshot before = drawnMesh(pRend, m_dc);

    // Secondary structure: residues 1-10 become a strand (binormal from C=O,
    // sheet smoothing weight)
    for (int i = 1; i <= 10; ++i)
        m_mol->getResidue("A", molstr::ResidIndex(i))->setPropStr("secondary", "sheet");
    qsys::ObjectEvent obe;
    obe.setType(qsys::ObjectEvent::OBE_CHANGED);
    obe.setTarget(m_mol->getUID());
    obe.setDescr("secondary");
    m_mol->fireObjectEvent(obe);

    const PrimSnapshot afterSec = drawnMesh(pRend, m_dc);
    EXPECT_NE(afterSec.geom, before.geom);
    EXPECT_EQ(afterSec.geom, drawnMesh(newRibbon(0.0), m_dc).geom);

    // Smoothing
    dynamic_cast<molvis::RibbonRenderer *>(pRend.get())->setHelixSmooth(0.7);
    EXPECT_EQ(drawnMesh(pRend, m_dc).geom, drawnMesh(newRibbon(0.7), m_dc).geom);
}

// The cartoon keeps its helix / sheet / coil elements (control point sources,
// weights, sheet C/O atoms) across atom moves and rebuilds them when the
// secondary structure or a smoothing / anchor property changes: the chunked
// update after such a change gives the mesh of a fresh build.
TEST_F(TubeGpuMeshTest, CartoonElementsRebuiltOnSecondaryAndProps)
{
    auto newCartoon = [this](double dCoilSmo, double dAnchorWgt) {
        qsys::RendererPtr pR = newRenderer("cartoon");
        pR->setPropReal("coil_smooth", dCoilSmo);
        pR->setPropReal("anchor_weight", dAnchorWgt);
        return pR;
    };

    qsys::RendererPtr pRend = newCartoon(-1.0, 10.0);
    drawnMesh(pRend, m_dc);

    // Secondary structure: residues 1-10 become a strand
    for (int i = 1; i <= 10; ++i)
        m_mol->getResidue("A", molstr::ResidIndex(i))->setPropStr("secondary", "sheet");
    qsys::ObjectEvent obe;
    obe.setType(qsys::ObjectEvent::OBE_CHANGED);
    obe.setTarget(m_mol->getUID());
    obe.setDescr("secondary");
    m_mol->fireObjectEvent(obe);
    drawnMesh(pRend, m_dc);

    moveAtoms(m_mol);
    PrimSnapshot updated = drawnMesh(pRend, m_dc);
    EXPECT_EQ(lastPass(pRend), TubeGpuSupport::TG_PASS_CHUNKED);
    EXPECT_EQ(updated.geom, drawnMesh(newCartoon(-1.0, 10.0), m_dc).geom);

    // Smoothing and anchor weight
    pRend->setPropReal("coil_smooth", 1.0);
    pRend->setPropReal("anchor_weight", 3.0);
    drawnMesh(pRend, m_dc);

    moveAtoms(m_mol);
    updated = drawnMesh(pRend, m_dc);
    EXPECT_EQ(lastPass(pRend), TubeGpuSupport::TG_PASS_CHUNKED);
    EXPECT_EQ(updated.geom, drawnMesh(newCartoon(1.0, 3.0), m_dc).geom);
}

/// Width of the tube at each residue but the first, from the opposite vertices
/// of the rings (16 section vertices, 6 rings per residue, no caps; every ring
/// is drawn as a strip of the pairs of a new and a previous vertex)
static std::vector<double> tubeWidths(qsys::RendererPtr pR, MockDisplayContext &dc)
{
    RingSharing rs(false);
    pR->setPropStr("start_captype", "none");
    pR->setPropStr("end_captype", "none");
    pR->display(&dc);
    const gfx::TrigGpuPrim &prim = dynamic_cast<TubeGpuSupport *>(pR.get())->tubeGpuPrim();
    const int nStrip = 2 * (16 + 1);
    EXPECT_EQ(prim.getVertexSize(), 45 * 6 * nStrip);
    std::vector<double> res;
    for (int i = 1; i < 46; ++i) {
        const int iv = (6 * i - 1) * nStrip;
        res.push_back((prim.getVertex(iv) - prim.getVertex(iv + 16)).length() / 2.0);
    }
    return res;
}

// The putty properties are kept as an entry to the scheme made from them: the
// widths at the residues are those of the putty formulas, section.width is
// their unit, and it may be changed afterwards.
TEST_F(TubeGpuMeshTest, PuttyWidthsAtResidues)
{
    qsys::RendererPtr pR = newRenderer("tube");
    pR->setPropReal("putty_loscl", 4.0);
    pR->setPropReal("putty_hiscl", 2.5);

    auto check = [&](double w) {
        std::vector<double> b;
        for (int i = 1; i <= 46; ++i)
            b.push_back(
                m_mol->getResidue("A", molstr::ResidIndex(i))->getAtom("CA")->getBfac());
        const double lo = *std::min_element(b.begin(), b.end());
        const double hi = *std::max_element(b.begin(), b.end());
        double mean = 0.0;
        for (double v : b) mean += v / 46.0;
        const bool bUni = (hi == lo);

        for (const char *mode : {"linear1", "scale1"}) {
            SCOPED_TRACE(std::string(mode) + (bUni ? " uniform" : ""));
            pR->setPropStr("putty_mode", mode);
            const std::vector<double> got = tubeWidths(pR, m_dc);
            for (int i = 1; i < 46; ++i) {
                double scl;
                if (std::string(mode) == "linear1")
                    scl = 0.25 + (2.5 - 0.25) * (bUni ? 0.5 : (b[i] - lo) / (hi - lo));
                else if (bUni)
                    scl = 1.0;
                else if (b[i] < mean)
                    scl = 0.25 + (1.0 - 0.25) * (b[i] - lo) / (mean - lo);
                else
                    scl = 1.0 + (2.5 - 1.0) * (b[i] - mean) / (hi - mean);
                EXPECT_NEAR(got[i - 1], w * scl, 1e-4) << "residue " << i + 1;
            }
        }
    };

    check(dynamic_cast<molvis::TubeRenderer *>(pR.get())->getWidth());
    // through the nested property, as the inspector does
    ASSERT_TRUE(pR->setNestedProperty("section.width", qlib::LVariant(0.8)));
    check(0.8);

    for (auto it = m_mol->beginAtom(); it != m_mol->endAtom(); ++it) it->second->setBfac(12.3);
    dynamic_cast<molvis::TubeRenderer *>(pR.get())->invalidateDisplayCache();
    check(0.8);
}

// The widths of a scheme are looked up, not evaluated, in the parallel
// coordinate update, which gives the mesh of a fresh build.
TEST_F(TubeGpuMeshTest, WidthSchemeInParallelUpdate)
{
    auto newTube = [&]() {
        qsys::RendererPtr pR = newRenderer("tube");
        auto *pScheme = MB_NEW molstr::BfacScalar();
        // a zero width at the lowest B-factor: its normals must not vanish
        pScheme->setupRamp(molstr::RampScalar::RS_AUTO_PIVOT,
                           molstr::RampScalar::RS_CURVE_LINEAR, 0.0, 0.5, 1.5);
        dynamic_cast<molvis::TubeRenderer *>(pR.get())
            ->setWidthScheme(molstr::ScalarSchemePtr(pScheme));
        return pR;
    };
    qsys::RendererPtr pR = newTube();
    drawnMesh(pR, m_dc);
    moveAtoms(m_mol);

    TubeGpuSupport::setParallelMinVerts(0);
    const PrimSnapshot updated = drawnMesh(pR, m_dc);
    TubeGpuSupport::setParallelMinVerts(TubeGpuSupport::TG_DEFAULT_PARALLEL_MIN_VERTS);
    EXPECT_TRUE(dynamic_cast<TubeGpuSupport *>(pR.get())->tubeGpuLastParallel());
    EXPECT_EQ(updated.geom, drawnMesh(newTube(), m_dc).geom);
    EXPECT_NE(updated.geom, drawnMesh(newRenderer("tube"), m_dc).geom);

    for (std::size_t i = 0; i < updated.geom.size(); i += 6) {
        const float *n = &updated.geom[i + 3];
        ASSERT_NEAR(n[0] * n[0] + n[1] * n[1] + n[2] * n[2], 1.0, 1e-2) << "vertex " << i / 6;
    }
}

// Diagnostic for the slab cap of the tube-like renderers (run on demand):
// whether the mesh is closed and its triangles consistently oriented, by
// position (vertices within 1e-4 are one point). Prints the edges with one
// face (open), with more than two (and of those, the ones whose faces do not
// cancel in pairs of opposite directions), the manifold edges whose two
// faces run the same way (flipped), and the connected parts with their
// signed volumes (positive: outward faces).
void printMeshReport(const char *label, const gfx::TrigGpuPrim &prim)
{
    std::map<std::tuple<long, long, long>, int> posId;
    std::vector<int> vid(prim.getVertexSize());
    std::vector<Vector4D> vpos;
    for (int i = 0; i < prim.getVertexSize(); ++i) {
        const Vector4D v = prim.getVertex(i);
        auto key = std::make_tuple(std::lround(v.x() * 1e4), std::lround(v.y() * 1e4),
                                   std::lround(v.z() * 1e4));
        auto it = posId.find(key);
        if (it == posId.end()) {
            it = posId.emplace(key, int(vpos.size())).first;
            vpos.push_back(v);
        }
        vid[i] = it->second;
    }

    // connected parts by shared points (union-find)
    std::vector<int> parent(vpos.size());
    for (std::size_t i = 0; i < parent.size(); ++i) parent[i] = int(i);
    std::function<int(int)> root = [&](int x) {
        while (parent[x] != x) x = parent[x] = parent[parent[x]];
        return x;
    };

    std::map<std::pair<int, int>, int> directed;
    std::vector<std::array<int, 3>> tris;
    int ndegen = 0;
    for (int f = 0; f < prim.getFaceSize(); ++f) {
        int iv[3];
        prim.getFace(f, iv[0], iv[1], iv[2]);
        const int a = vid[iv[0]], b = vid[iv[1]], c = vid[iv[2]];
        if (a == b || b == c || c == a) {
            ++ndegen;
            continue;
        }
        tris.push_back({a, b, c});
        parent[root(a)] = root(b);
        parent[root(b)] = root(c);
        ++directed[{a, b}];
        ++directed[{b, c}];
        ++directed[{c, a}];
    }
    std::map<int, double> vol;
    for (const auto &t : tris)
        vol[root(t[0])] += vpos[t[0]].dot(vpos[t[1]].cross(vpos[t[2]])) / 6.0;
    int nNeg = 0;
    double vmin = 1e300;
    for (const auto &v : vol) {
        if (v.second < 0.0) ++nNeg;
        vmin = std::min(vmin, v.second);
    }

    int nOpen = 0, nMulti = 0, nMultiUnbal = 0, nFlip = 0, nEdge = 0;
    for (const auto &e : directed) {
        const int ab = e.second;
        auto r = directed.find({e.first.second, e.first.first});
        const int ba = (r == directed.end()) ? 0 : r->second;
        if (e.first.first > e.first.second && ba > 0) continue;  // counted once
        ++nEdge;
        const int n = ab + ba;
        if (n == 1) ++nOpen;
        else if (n > 2) {
            ++nMulti;
            if (ab != ba) ++nMultiUnbal;
        }
        else if (ab != ba) ++nFlip;
    }
    std::printf("[%s] faces %d (degenerate %d), edges %d: open %d, >2 faces %d (unbalanced %d), "
                "flipped %d; parts %d (negative volume %d, least %g)\n",
                label, prim.getFaceSize(), ndegen, nEdge, nOpen, nMulti, nMultiUnbal, nFlip,
                int(vol.size()), nNeg, vmin);
}

TEST_P(TubeGpuMeshTest, DISABLED_ClosedOrientedMesh)
{
    const std::string type = GetParam();
    // the section types and the end caps
    const int sects[] = {molvis::TubeSection::TS_ELLIPTICAL, molvis::TubeSection::TS_SQUARE,
                         molvis::TubeSection::TS_RECT, molvis::TubeSection::TS_MOLSCR};
    const char *sectNames[] = {"elliptical", "roundsquare", "rectangle", "fancy1"};
    for (int k = 0; k < 4; ++k) {
        for (const char *cap : {"sphere", "flat"}) {
            qsys::RendererPtr pR = newRenderer(type.c_str());
            if (auto *pT = dynamic_cast<molvis::TubeRenderer *>(pR.get()))
                pT->getTubeSection()->setType(sects[k]);
            if (auto *pRb = dynamic_cast<molvis::RibbonRenderer *>(pR.get())) {
                pRb->getHelixSection()->setType(sects[k]);
                pRb->getSheetSection()->setType(sects[k]);
                pRb->getCoilSection()->setType(sects[k]);
            }
            if (auto *pC = dynamic_cast<molvis::Ribbon2Renderer *>(pR.get())) {
                pC->getHelixSection()->setType(sects[k]);
                pC->getSheetSection()->setType(sects[k]);
                pC->getCoilSection()->setType(sects[k]);
                pC->getRibHelixSection()->setType(sects[k]);
            }
            pR->setPropStr("start_captype", cap);
            pR->setPropStr("end_captype", cap);
            pR->display(&m_dc);
            const std::string label = type + " " + sectNames[k] + " " + cap;
            printMeshReport(label.c_str(),
                            dynamic_cast<TubeGpuSupport *>(pR.get())->tubeGpuPrim());
        }
    }
}

INSTANTIATE_TEST_SUITE_P(TubeLike, TubeGpuMeshTest,
                         ::testing::Values("tube", "ribbon", "cartoon", "cartoon-ribhelix"));

// Load the tRNA test structure ready for the nucleic-acid renderer. No
// topology files in the tests: link the consecutive residues and set the base
// types by residue name.
static MolCoordPtr loadLinkedRNA(qsys::ScenePtr pScene)
{
    MolCoordPtr pMol = loadPDB("1ehz_rna.pdb", pScene, "rna");
    for (int i = 1; i <= 76; ++i) {
        molstr::MolResiduePtr pRes = pMol->getResidue("A", molstr::ResidIndex(i));
        if (pRes.isnull()) continue;
        const qlib::LString rn = pRes->getName();
        pRes->setPropStr("basetype", (rn.equals("A") || rn.equals("G")) ? "pur" : "pyr");
        molstr::MolResiduePtr pNext = pMol->getResidue("A", molstr::ResidIndex(i + 1));
        if (!pNext.isnull()) pRes->setLinkNext(pNext);
    }
    return pMol;
}

// The nucleic-acid renderer records its base sticks in the same traversal:
// they are rewritten in place with the tube and ring mesh.
TEST(NARendererGpuMeshTest, AtomsMovedUpdatesSticksInPlace)
{
    qsys::ScenePtr pScene = qsys::SceneManager::getInstance()->createScene();
    MolCoordPtr pMol = loadLinkedRNA(pScene);

    MockDisplayContext dc;
    auto newNA = [&]() {
        qsys::RendererPtr pR = pMol->createRenderer("nucl");
        auto *pNA = dynamic_cast<molvis::NARenderer *>(pR.get());
        pNA->setPivAtomName("P");
        pNA->setBaseType(molvis::NARenderer::NAREND_DETAIL1);
        return pR;
    };
    auto sticks = [](qsys::RendererPtr pR) {
        auto *pNA = dynamic_cast<molvis::NARenderer *>(pR.get());
        std::vector<double> v;
        for (const auto &st : pNA->getSpheres())
            v.insert(v.end(), {st.pos1.x(), st.pos1.y(), st.pos1.z(), double(st.name)});
        for (const auto &st : pNA->getCylinders())
            v.insert(v.end(), {st.pos1.x(), st.pos1.y(), st.pos1.z(), st.pos2.x(),
                               st.pos2.y(), st.pos2.z(), double(st.name)});
        return v;
    };

    qsys::RendererPtr pRend = newNA();
    const PrimSnapshot built = drawnMesh(pRend, dc);
    const std::vector<double> builtSticks = sticks(pRend);
    ASSERT_GT(built.geom.size(), 0u);
    ASSERT_GT(builtSticks.size(), 0u);

    moveAtoms(pMol);
    const PrimSnapshot updated = drawnMesh(pRend, dc);
    EXPECT_EQ(lastPass(pRend), TubeGpuSupport::TG_PASS_SERIAL);
    EXPECT_EQ(updated.name, built.name);
    EXPECT_NE(sticks(pRend), builtSticks);

    // Same as a fresh build from the moved atoms
    qsys::RendererPtr pFresh = newNA();
    EXPECT_EQ(drawnMesh(pFresh, dc).geom, updated.geom);
    EXPECT_EQ(sticks(pFresh), sticks(pRend));

    const qlib::uid_t uid = pScene->getUID();
    pRend = qsys::RendererPtr();
    pFresh = qsys::RendererPtr();
    pMol = MolCoordPtr();
    pScene = qsys::ScenePtr();
    qsys::SceneManager::getInstance()->destroyScene(uid);
}

// Diagnostic for the slab cap (run on demand): the mesh of the nucleic-acid
// renderer per base type (printMeshReport).
TEST(NARendererGpuMeshTest, DISABLED_ClosedOrientedMesh)
{
    qsys::ScenePtr pScene = qsys::SceneManager::getInstance()->createScene();
    MolCoordPtr pMol = loadLinkedRNA(pScene);
    MockDisplayContext dc;
    const char *names[] = {"basepair", "simple1", "detail1", "detail2"};
    for (int t = 0; t < 4; ++t) {
        qsys::RendererPtr pR = pMol->createRenderer("nucl");
        auto *pNA = dynamic_cast<molvis::NARenderer *>(pR.get());
        pNA->setPivAtomName("P");
        pNA->setBaseType(t);
        pR->display(&dc);
        printMeshReport((std::string("nucl ") + names[t]).c_str(), pNA->tubeGpuPrim());
    }
    const qlib::uid_t uid = pScene->getUID();
    pMol = MolCoordPtr();
    pScene = qsys::ScenePtr();
    qsys::SceneManager::getInstance()->destroyScene(uid);
}

// A zero base size (the GUI's "None" base type) records no base sticks, so
// zero-radius impostors never reach the shaders; the tube is still drawn,
// and a positive size brings the sticks back.
TEST(NARendererGpuMeshTest, ZeroBaseSizeRecordsNoSticks)
{
    qsys::ScenePtr pScene = qsys::SceneManager::getInstance()->createScene();
    MolCoordPtr pMol = loadLinkedRNA(pScene);

    MockDisplayContext dc;
    qsys::RendererPtr pRend = pMol->createRenderer("nucl");
    auto *pNA = dynamic_cast<molvis::NARenderer *>(pRend.get());
    pNA->setPivAtomName("P");
    pNA->setBaseType(molvis::NARenderer::NAREND_BP);
    pNA->setBaseSize(0.0);

    EXPECT_GT(drawnMesh(pRend, dc).geom.size(), 0u);
    EXPECT_TRUE(pNA->getSpheres().empty());
    EXPECT_TRUE(pNA->getCylinders().empty());

    pNA->setBaseSize(0.5);
    drawnMesh(pRend, dc);
    EXPECT_FALSE(pNA->getCylinders().empty());

    const qlib::uid_t uid = pScene->getUID();
    pNA = nullptr;
    pRend = qsys::RendererPtr();
    pMol = MolCoordPtr();
    pScene = qsys::ScenePtr();
    qsys::SceneManager::getInstance()->destroyScene(uid);
}

// Once the mesh is in the GPU primitive, an update writes only the flagged
// data straight into the primitive's vertex array (hit names kept), and
// reports a topology change.
TEST(TubeMeshBuilderTest, UpdateWritesIntoGpuPrim)
{
    auto drawStrip = [](TubeMeshBuilder &mb, int nverts, double dx, int name) {
        mb.loadName(name);
        mb.normal(Vector4D(0, 0, 2));
        mb.startTriangleStrip();
        for (int i = 0; i < nverts; ++i) mb.vertex(Vector4D(i + dx, i % 2, 0));
        mb.end();
    };
    auto drawFan = [](TubeMeshBuilder &mb, int name) {
        mb.loadName(name);
        mb.startTriangleFan();
        for (int i = 0; i < 4; ++i) mb.vertex(Vector4D(0, i, 1));
        mb.end();
    };

    MockDisplayContext dc;
    gfx::TrigGpuPrim prim;
    ASSERT_TRUE(prim.init(&dc));

    TubeMeshBuilder mb;
    mb.startBuild(qlib::invalid_uid);
    drawStrip(mb, 4, 0.0, 5);
    drawFan(mb, 7);
    ASSERT_TRUE(mb.finish());
    EXPECT_EQ(mb.getFaceSize(), 4);
    mb.toGpuPrim(&dc, prim);
    mb.releaseVertexData();
    EXPECT_EQ(prim.getVertexSize(), 8);
    EXPECT_EQ(prim.getHitName(0), gfx::encodeHitName(5));
    EXPECT_EQ(prim.getHitName(4), gfx::encodeHitName(7));
    // the mesh goes into the layout the update path writes
    EXPECT_EQ(prim.getLayout(), gfx::TrigGpuPrim::LAYOUT_PACKED);
    EXPECT_DOUBLE_EQ(prim.getNormal(0).z(), 1.0);  // normalized

    // Same topology: positions rewritten, hit names kept
    mb.startUpdate(qlib::invalid_uid, TubeMeshBuilder::UPD_GEOM, prim.getPackedArrays());
    drawStrip(mb, 4, 10.0, 99);
    drawFan(mb, 99);
    EXPECT_TRUE(mb.finish());
    EXPECT_DOUBLE_EQ(prim.getVertex(0).x(), 10.0);
    EXPECT_DOUBLE_EQ(prim.getVertex(3).x(), 13.0);
    EXPECT_DOUBLE_EQ(prim.getNormal(0).z(), 1.0);
    EXPECT_EQ(prim.getHitName(4), gfx::encodeHitName(7));

    // A longer strip is a topology change
    mb.startUpdate(qlib::invalid_uid, TubeMeshBuilder::UPD_GEOM, prim.getPackedArrays());
    drawStrip(mb, 6, 0.0, 5);
    EXPECT_FALSE(mb.finish());
}

// A ring band takes the new ring's vertices only and gives the triangles of
// the strip pairing them with the previous ring's (the leading vertices of
// the preceding ring strip or band). Only a ring strip or band starts a ring.
TEST(TubeMeshBuilderTest, RingBandConnectsToPreviousRing)
{
    // ring r (3 vertices) at x = r
    auto ringStrip = [](TubeMeshBuilder &mb) {
        mb.startRingStrip();
        for (int j = 0; j < 3; ++j) {
            mb.vertex(Vector4D(1, j, 0));  // new ring
            mb.vertex(Vector4D(0, j, 0));  // previous ring
        }
        mb.end();
    };
    auto band = [](TubeMeshBuilder &mb, double x) {
        mb.startRingBand();
        for (int j = 0; j < 3; ++j) mb.vertex(Vector4D(x, j, 0));
        mb.end();
    };

    MockDisplayContext dc;
    gfx::TrigGpuPrim prim;
    ASSERT_TRUE(prim.init(&dc));

    TubeMeshBuilder mb;
    mb.startBuild(qlib::invalid_uid);
    EXPECT_FALSE(mb.hasRing());
    ringStrip(mb);
    ASSERT_TRUE(mb.hasRing());
    band(mb, 2.0);
    band(mb, 3.0);
    ASSERT_TRUE(mb.finish());
    EXPECT_EQ(mb.getVertexSize(), 12);
    EXPECT_EQ(mb.getFaceSize(), 12);
    mb.toGpuPrim(&dc, prim);
    mb.releaseVertexData();

    // The first band is the strip new0, old0, new1, old1, ... with the old
    // ring at the strip's leading vertices 0, 2, 4
    int v1, v2, v3;
    prim.getFace(4, v1, v2, v3);
    EXPECT_EQ(std::vector<int>({v1, v2, v3}), std::vector<int>({6, 0, 7}));
    prim.getFace(5, v1, v2, v3);
    EXPECT_EQ(std::vector<int>({v1, v2, v3}), std::vector<int>({2, 7, 0}));
    // The second band connects to the first band's vertices
    prim.getFace(8, v1, v2, v3);
    EXPECT_EQ(std::vector<int>({v1, v2, v3}), std::vector<int>({9, 6, 10}));

    // The same traversal updates in place
    mb.startUpdate(qlib::invalid_uid, TubeMeshBuilder::UPD_GEOM, prim.getPackedArrays());
    ringStrip(mb);
    band(mb, 5.0);
    band(mb, 6.0);
    EXPECT_TRUE(mb.finish());
    EXPECT_DOUBLE_EQ(prim.getVertex(9).x(), 6.0);

    // A plain strip or fan does not start a ring
    mb.startBuild(qlib::invalid_uid);
    ringStrip(mb);
    mb.startTriangleFan();
    for (int i = 0; i < 3; ++i) mb.vertex(Vector4D(0, i, 1));
    mb.end();
    EXPECT_FALSE(mb.hasRing());
    mb.finish();
}

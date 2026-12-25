// -*-Mode: C++;-*-
//
// Slab cap of surfaces (gfx::ClipCapPrim): the count pass projection, and the
// properties that switch the cap on.
//

#include "../surface/atom_color_test_util.hpp"

#include <cmath>
#include <random>

#include <gfx/ClipCapPrim.hpp>
#include <gfx/DisplayContext.hpp>
#include <qlib/LDOM2Tree.hpp>
#include "xtal/DensityMap.hpp"
#include "xtal/MapSurfRenderer.hpp"

using namespace atomcoltest;
using gfx::ClipCapPrim;
using qlib::Matrix4D;
using qlib::Vector4D;

namespace {

/// Clip-space z / w of an eye-space point at depth z (negative, in front)
double ndcZ(const Matrix4D &proj, double z)
{
    Vector4D v(0.0, 0.0, z, 1.0);
    proj.xform4D(v);
    return v.z() / v.w();
}

}  // namespace

// The count pass must clip at the same near plane as the normal draw (the
// cap is the cut at that plane), and must not clip at the far plane: a solid
// reaching beyond it would be counted an even number of times and lose its
// cap. Holds for both projections; x / y are untouched.
TEST(ClipCapPrimTest, CountProjectionKeepsNearAndDropsFar)
{
    const float n = 85.0f, f = 115.0f;
    const Matrix4D projs[2] = {
        gfx::DisplayContext::makeOrthoProjMat(20.0f, 1.5f, n, f),
        gfx::DisplayContext::makePersProjMat(20.0f, 1.5f, n, f, 100.0f),
    };
    for (const Matrix4D &proj : projs) {
        const Matrix4D cnt = ClipCapPrim::countProjMat(proj);

        EXPECT_NEAR(ndcZ(proj, -n), -1.0, 1e-6);
        EXPECT_NEAR(ndcZ(cnt, -n), -1.0, 1e-6) << "near plane moved";
        // far behind the far plane: clipped by the normal projection, kept
        // by the count projection
        EXPECT_GT(ndcZ(proj, -10.0 * f), 1.0);
        EXPECT_LT(ndcZ(cnt, -10.0 * f), 1.0) << "far plane still clips";

        for (int j = 1; j <= 4; ++j) {
            EXPECT_DOUBLE_EQ(cnt.aij(1, j), proj.aij(1, j));
            EXPECT_DOUBLE_EQ(cnt.aij(2, j), proj.aij(2, j));
            EXPECT_DOUBLE_EQ(cnt.aij(4, j), proj.aij(4, j));
        }

        // the cap plane lies just behind the near plane
        const Vector4D p = ClipCapPrim::capPlanePoint(proj, 0.0, 0.0);
        EXPECT_LT(p.z(), -n);
        EXPECT_GT(p.z(), -n - 0.1);
    }
}

class ClipCapPropTest : public SceneFixture
{
};

// The scene switch and the renderer's cap properties are off / default in a
// scene that does not set them (old files draw as before), their defaults are
// not stored, and the set values survive writing and reading.
TEST_F(ClipCapPropTest, DefaultsAreNotStoredAndValuesRoundTrip)
{
    EXPECT_FALSE(m_pScene->isClipCap());
    EXPECT_TRUE(m_pScene->isPropDefault("clip_cap"));

    auto addRend = [this](const char *name) {
        xtal::DensityMap *pMap = MB_NEW xtal::DensityMap();
        qsys::ObjectPtr pObj(pMap);
        pObj->setName(name);
        m_pScene->addObject(pObj);
        xtal::MapSurfRenderer *pMSR = MB_NEW xtal::MapSurfRenderer();
        qsys::RendererPtr pRend(pMSR);
        pMSR->resetAllProps();
        pObj->attachRenderer(pRend);
        return pMSR;
    };

    xtal::MapSurfRenderer *pMSR = addRend("a");
    EXPECT_EQ(pMSR->getClipCapMode(), ClipCapPrim::MODE_SOLID);
    EXPECT_TRUE(pMSR->isPropDefault("clip_cap_mode"));
    EXPECT_TRUE(pMSR->isPropDefault("clip_cap_color"));

    pMSR->setClipCapMode(ClipCapPrim::MODE_OFF);
    pMSR->setDefaultPropFlag("clip_cap_mode", false);
    qlib::LDom2Node node;
    pMSR->writeTo2(&node);

    xtal::MapSurfRenderer *pReread = addRend("b");
    pReread->readFrom2(&node);
    EXPECT_EQ(pReread->getClipCapMode(), ClipCapPrim::MODE_OFF);
}

// A renderer's clip planes live in the clip_planes property alone
// ("nx ny nz px py pz", the normal stored at unit length): no plane by
// default, the value survives writing and reading, and a value the renderer
// cannot hold (a zero normal, more planes than MAX_CLIP_PLANES) is refused
// without changing the planes.
TEST_F(ClipCapPropTest, ClipPlanesRoundTripAndRefusals)
{
    auto addRend = [this](const char *name) {
        xtal::DensityMap *pMap = MB_NEW xtal::DensityMap();
        qsys::ObjectPtr pObj(pMap);
        pObj->setName(name);
        m_pScene->addObject(pObj);
        xtal::MapSurfRenderer *pMSR = MB_NEW xtal::MapSurfRenderer();
        qsys::RendererPtr pRend(pMSR);
        pMSR->resetAllProps();
        pObj->attachRenderer(pRend);
        return pMSR;
    };

    xtal::MapSurfRenderer *pMSR = addRend("p");
    EXPECT_TRUE(pMSR->getClipPlanes().empty());
    EXPECT_TRUE(pMSR->isPropDefault("clip_planes"));
    EXPECT_FALSE(m_pScene->hasClippedRenderer());

    pMSR->setClipPlanesStr("0 0 -2 1 2 3");
    pMSR->setDefaultPropFlag("clip_planes", false);
    ASSERT_EQ(pMSR->getClipPlanes().size(), 1u);
    EXPECT_NEAR(pMSR->getClipPlanes()[0].normal.z(), -1.0, 1e-12);
    EXPECT_TRUE(m_pScene->hasClippedRenderer());

    EXPECT_THROW(pMSR->setClipPlanesStr("0 0 0 1 2 3"), qlib::IllegalArgumentException);
    EXPECT_THROW(pMSR->setClipPlanesStr("1 0 0 0 0 0|0 1 0 0 0 0"),
                 qlib::IllegalArgumentException);
    EXPECT_THROW(pMSR->setClipPlanesStr("1 0 0"), qlib::IllegalArgumentException);
    EXPECT_EQ(pMSR->getClipPlanes().size(), 1u);

    qlib::LDom2Node node;
    pMSR->writeTo2(&node);
    xtal::MapSurfRenderer *pReread = addRend("q");
    pReread->readFrom2(&node);
    ASSERT_EQ(pReread->getClipPlanes().size(), 1u);
    EXPECT_NEAR(pReread->getClipPlanes()[0].point.y(), 2.0, 1e-9);
    EXPECT_NEAR(pReread->getClipPlanes()[0].normal.z(), -1.0, 1e-9);
}

namespace {

/// Full-region isosurf renderer of an n^3 map (1 A grid)
xtal::MapSurfRenderer *addMapRend(qsys::ScenePtr pScene, const char *name,
                                  const std::vector<float> &data, int n)
{
    xtal::DensityMap *pMap = MB_NEW xtal::DensityMap();
    pMap->setMapFloatArray(data.data(), n, n, n, 0, 1, 2);
    pMap->setMapParams(0, 0, 0, n, n, n);
    pMap->setXtalParams(n, n, n, 90.0, 90.0, 90.0);
    qsys::ObjectPtr pObj(pMap);
    pObj->setName(name);
    pScene->addObject(pObj);

    xtal::MapSurfRenderer *pMSR = MB_NEW xtal::MapSurfRenderer();
    qsys::RendererPtr pRend(pMSR);
    pMSR->resetAllProps();
    pObj->attachRenderer(pRend);
    pMSR->setUsePBC(false);
    pMSR->setRegionMode(xtal::MapRenderer::REGION_FULL);
    pMSR->setLod(1);
    pMSR->setUseAbsLev(true);
    return pMSR;
}

}  // namespace

// The slab cap counts the mesh by parity, so every edge has to belong to an
// even number of triangles. White noise crossing the box faces has every
// marching-cubes configuration, the saddle faces on the border included
// (which used to get no cap triangles and left holes). Closed with the
// displayed border caps, and, where cap_mode shows none, with the caps made
// for the count alone, at a positive and at a negative level.
TEST_F(ClipCapPropTest, CountedMeshIsClosed)
{
    const int n = 32;
    std::mt19937 rng(7);
    std::normal_distribution<float> gauss(0.0f, 1.0f);
    std::vector<float> noise(n * n * n);
    for (float &v : noise) v = gauss(rng);
    xtal::MapSurfRenderer *pMSR = addMapRend(m_pScene, "noise", noise, n);

    size_t nOdd = 0, nMulti = 0;
    pMSR->setLevel(0.3);
    ASSERT_GT(pMSR->countMeshEdges(nOdd, nMulti), 0u);
    EXPECT_EQ(nOdd, 0u) << "displayed border caps";

    pMSR->setCapMode(xtal::MapSurfRenderer::CAP_OFF);
    pMSR->countMeshEdges(nOdd, nMulti);
    EXPECT_GT(nOdd, 0u) << "open without caps (the test would prove nothing otherwise)";
    pMSR->countMeshEdges(nOdd, nMulti, true);
    EXPECT_EQ(nOdd, 0u) << "count caps";

    pMSR->setLevel(-0.3);
    pMSR->countMeshEdges(nOdd, nMulti, true);
    EXPECT_EQ(nOdd, 0u) << "count caps, negative level";
}

// At a negative level the surface encloses the values below it, so the caps
// made for the count have to fill that side: for one negative blob on a box
// face, the section of the blob, not the rest of the six faces (which would
// invert the slab cap).
TEST_F(ClipCapPropTest, CountCapsFillTheSolidAtANegativeLevel)
{
    const int n = 32;
    std::vector<float> data(n * n * n, 0.0f);
    for (int k = 0; k < n; ++k)
        for (int j = 0; j < n; ++j)
            for (int i = 0; i < n; ++i) {
                const double d2 = i * i + (j - 16.0) * (j - 16.0) + (k - 16.0) * (k - 16.0);
                data[i + (j + k * n) * n] = float(-std::exp(-d2 / (2.0 * 16.0)));
            }
    xtal::MapSurfRenderer *pMSR = addMapRend(m_pScene, "negblob", data, n);
    pMSR->setCapMode(xtal::MapSurfRenderer::CAP_OFF);
    pMSR->setLevel(-0.5);

    size_t nOdd = 0, nMulti = 0;
    const size_t nSurf = pMSR->countMeshEdges(nOdd, nMulti);
    const size_t nAll = pMSR->countMeshEdges(nOdd, nMulti, true);
    EXPECT_EQ(nOdd, 0u);
    // the blob's section is a disc of radius ~4.7 cells (~70 cells); one
    // whole face alone would be 31 * 31 * 2 triangles
    EXPECT_GT(nAll, nSurf);
    EXPECT_LT(nAll - nSurf, 400u);
}

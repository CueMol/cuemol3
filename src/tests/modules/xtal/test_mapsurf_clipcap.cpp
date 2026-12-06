// -*-Mode: C++;-*-
//
// Slab cap of surfaces (gfx::ClipCapPrim): the count pass projection, and the
// properties that switch the cap on.
//

#include "../surface/atom_color_test_util.hpp"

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

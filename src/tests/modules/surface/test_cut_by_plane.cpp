//
// Cutting a molecular surface by a plane (MolSurfObj::cutByPlane2): the
// half on the side the normal points to is kept, the cut is closed with a
// section in the plane, and in a scene the cut is one undoable edit.
//

#include <gtest/gtest.h>
#include <common.h>

#include <qlib/Vector4D.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
#include "surface/MolSurfObj.hpp"

#include <cmath>
#include <vector>

using qlib::Vector4D;
using surface::MolSurfObj;
using surface::MolSurfObjPtr;
using surface::MSFace;
using surface::MSVert;

namespace {

  const double SPHERE_R = 3.0;
  const double DENSITY = 4.0;

  /// The SES of one atom at the origin: a closed sphere of radius SPHERE_R
  MolSurfObjPtr makeSphere()
  {
    MolSurfObjPtr pObj(MB_NEW MolSurfObj());
    std::vector<Vector4D> ary = {Vector4D(0, 0, 0, SPHERE_R)};
    pObj->createSESFromArray(ary, DENSITY, 1.4);
    return pObj;
  }

  Vector4D vertPos(const MSVert &v)
  {
    return Vector4D(v.x, v.y, v.z);
  }

}  // namespace

// The plane x = 0.5 with the normal +x cuts the sphere into a cap of height
// R - 0.5. Only the vertices on the normal's side are left, every face names
// existing vertices, and the cut is closed by faces lying in the plane whose
// normals point against the plane normal (out of the kept solid) and whose
// total area is that of the cut disc, pi * (R^2 - 0.5^2).
TEST(CutByPlaneTest, KeepsTheNormalSideAndClosesTheCutWithASection)
{
  MolSurfObjPtr pObj = makeSphere();
  const int nvOrig = pObj->getVertSize();
  ASSERT_GT(nvOrig, 100);

  const double xcut = 0.5;
  // vertices within this distance are taken as lying on the plane
  const double tol = 2.0e-3;
  pObj->cutByPlane2(DENSITY, Vector4D(1, 0, 0), Vector4D(xcut, 0, 0), true, true);

  const int nv = pObj->getVertSize();
  ASSERT_GT(nv, 10);
  for (int i = 0; i < nv; ++i) {
    const Vector4D p = vertPos(pObj->getVertAt(i));
    ASSERT_GE(p.x(), xcut - tol) << "vertex " << i;
    // still on the sphere or inside it (the section)
    ASSERT_LE(p.length(), SPHERE_R + tol) << "vertex " << i;
  }

  double sectArea = 0.0;
  int nSect = 0, nBody = 0;
  ASSERT_GT(pObj->getFaceSize(), 10);
  for (int i = 0; i < pObj->getFaceSize(); ++i) {
    const MSFace &f = pObj->getFaceAt(i);
    ASSERT_LT((int) f.id1, nv) << "face " << i;
    ASSERT_LT((int) f.id2, nv) << "face " << i;
    ASSERT_LT((int) f.id3, nv) << "face " << i;
    const MSVert &v1 = pObj->getVertAt(f.id1);
    const MSVert &v2 = pObj->getVertAt(f.id2);
    const MSVert &v3 = pObj->getVertAt(f.id3);
    const bool bInPlane = std::fabs(v1.x - xcut) < tol && std::fabs(v2.x - xcut) < tol &&
                          std::fabs(v3.x - xcut) < tol;
    if (!bInPlane) {
      ++nBody;
      continue;
    }
    ++nSect;
    const Vector4D a = vertPos(v1), b = vertPos(v2), c = vertPos(v3);
    sectArea += 0.5 * (b - a).cross(c - a).length();
    EXPECT_NEAR(v1.nx, -1.0, 1e-6) << "section face " << i;
  }
  EXPECT_GT(nBody, 10);
  EXPECT_GT(nSect, 0);
  const double disc = M_PI * (SPHERE_R * SPHERE_R - xcut * xcut);
  EXPECT_NEAR(sectArea, disc, disc * 0.02);
}

// In a scene, a cut inside a transaction is exactly one undo step; undo
// restores the surface as it was and redo cuts it again.
TEST(CutByPlaneTest, CutInATransactionIsOneUndoStep)
{
  qsys::ScenePtr pScene = qsys::SceneManager::getInstance()->createScene();
  MolSurfObjPtr pObj = makeSphere();
  pObj->setName("sphere");
  pScene->addObject(pObj);

  const int nvOrig = pObj->getVertSize();
  const int nfOrig = pObj->getFaceSize();
  const Vector4D v0 = vertPos(pObj->getVertAt(0));
  const int nUndo = pScene->getUndoSize();

  pScene->startUndoTxn("Cut surface by plane");
  pObj->cutByPlane2(DENSITY, Vector4D(1, 0, 0), Vector4D(0.5, 0, 0), true, true);
  pScene->commitUndoTxn();

  const int nvCut = pObj->getVertSize();
  const int nfCut = pObj->getFaceSize();
  ASSERT_NE(nvCut, nvOrig);
  EXPECT_EQ(pScene->getUndoSize(), nUndo + 1);

  ASSERT_TRUE(pScene->undo(0));
  EXPECT_EQ(pObj->getVertSize(), nvOrig);
  EXPECT_EQ(pObj->getFaceSize(), nfOrig);
  EXPECT_TRUE(vertPos(pObj->getVertAt(0)).equals(v0));
  EXPECT_EQ(pScene->getUndoSize(), nUndo);

  ASSERT_TRUE(pScene->redo(0));
  EXPECT_EQ(pObj->getVertSize(), nvCut);
  EXPECT_EQ(pObj->getFaceSize(), nfCut);

  qsys::SceneManager::getInstance()->destroyScene(pScene->getUID());
}

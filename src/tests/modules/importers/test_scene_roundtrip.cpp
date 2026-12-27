// -*-Mode: C++;-*-
//
// A whole scene written to a .qsc file and read back: the molecule
// (embedded, since it has no source file) with its atoms, values and a
// hand-made bond, its renderer, and a saved camera with the visibility
// flags it carries.
//

#include <gtest/gtest.h>
#include <common.h>
#include <string>
#include "molstr/MolAtom.hpp"
#include "molstr/MolBond.hpp"
#include "molstr/MolCoord.hpp"
#include "qsys/Camera.hpp"
#include "qsys/Renderer.hpp"
#include "qsys/Scene.hpp"
#include "qsys/SceneManager.hpp"
#include "qsys/SceneXMLReader.hpp"
#include "qsys/SceneXMLWriter.hpp"

using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolBond;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::ResidIndex;
using qlib::LString;
using qlib::Vector4D;

namespace {

int addAtom(MolCoordPtr pMol, const char *resn, int resi, const char *name, const char *elem,
            double x, double bfac)
{
    MolAtomPtr pAtom(MB_NEW MolAtom());
    pAtom->setChainName("A");
    pAtom->setResName(resn);
    pAtom->setResIndex(ResidIndex(resi));
    pAtom->setName(name);
    pAtom->setElementName(elem);
    pAtom->setPos(Vector4D(x, 0.5, -2.0));
    pAtom->setBfac(bfac);
    return pMol->appendAtom(pAtom);
}

bool hasPersistentBond(MolCoordPtr pMol, int aid1, int aid2)
{
    for (MolCoord::BondIter it = pMol->beginBond(); it != pMol->endBond(); ++it) {
        MolBond *pBond = it->second;
        if (!pBond->isPersist()) continue;
        if ((pBond->getAtom1() == aid1 && pBond->getAtom2() == aid2) ||
            (pBond->getAtom1() == aid2 && pBond->getAtom2() == aid1))
            return true;
    }
    return false;
}

}  // namespace

TEST(SceneRoundTrip, MoleculeRendererAndCameraSurviveAQscFile)
{
    qsys::SceneManager *pSM = qsys::SceneManager::getInstance();
    qsys::ScenePtr pScene = pSM->createScene();

    // Values are set through the property system, as the app sets them: a
    // property written through its C++ setter alone still counts as
    // "default" and is left out of the file.
    MolCoordPtr pMol(MB_NEW MolCoord());
    pMol->setPropStr("name", "mol1");
    addAtom(pMol, "ALA", 5, "N", "N", 1.0, 10.0);
    addAtom(pMol, "ALA", 5, "CA", "C", 2.5, 12.5);
    const int aidCa = pMol->getAtom("A", ResidIndex(5), "CA")->getID();
    const int aidZn = addAtom(pMol, "ZN", 101, "ZN", "Zn", 30.0, 40.0);
    ASSERT_NE(pMol->makeBond(aidCa, aidZn, true), nullptr);
    pScene->addObject(pMol);
    pMol->forceEmbed();

    qsys::RendererPtr pRend = pMol->createRenderer("simple");
    ASSERT_FALSE(pRend.isnull());
    pRend->setPropStr("name", "lines1");

    // a camera that remembers the molecule as hidden, saved while it is shown
    qsys::CameraPtr pCam(MB_NEW qsys::Camera());
    pCam->setPropReal("zoom", 123.0);
    pScene->setCamera("cam1", pCam);
    pMol->setPropBool("visible", false);
    pScene->getCameraRef("cam1")->saveVisSettings(pScene);
    pMol->setPropBool("visible", true);
    const int nVis = pScene->getCameraRef("cam1")->getVisSize();
    ASSERT_GT(nVis, 0);

    const std::string path = ::testing::TempDir() + "/scene_roundtrip_test.qsc";
    {
        qsys::SceneXMLWriter w;
        w.setPath(path.c_str());
        w.attach(pScene);
        w.write();
        w.detach();
    }

    qsys::ScenePtr pScene2 = pSM->createScene();
    {
        qsys::SceneXMLReader r;
        r.setPath(path.c_str());
        r.attach(pScene2);
        ASSERT_NO_THROW(r.read());
        r.detach();
        EXPECT_TRUE(r.getErrMsg().isEmpty()) << r.getErrMsg().c_str();
    }

    ASSERT_EQ(pScene2->getObjectCount(), 1);
    MolCoordPtr pMol2(pScene2->getObjectByName("mol1"), qlib::no_throw_tag());
    ASSERT_FALSE(pMol2.isnull());
    EXPECT_EQ(pMol2->getAtomSize(), 3);
    MolAtomPtr pCa2 = pMol2->getAtom("A", ResidIndex(5), "CA");
    MolAtomPtr pZn2 = pMol2->getAtom("A", ResidIndex(101), "ZN");
    ASSERT_FALSE(pCa2.isnull());
    ASSERT_FALSE(pZn2.isnull());
    EXPECT_NEAR(pCa2->getPos().x(), 2.5, 1e-4);
    EXPECT_NEAR(pCa2->getPos().z(), -2.0, 1e-4);
    EXPECT_NEAR(pCa2->getBfac(), 12.5, 1e-4);
    EXPECT_TRUE(hasPersistentBond(pMol2, pCa2->getID(), pZn2->getID()));
    EXPECT_TRUE(pMol2->isVisible());

    ASSERT_EQ(pMol2->getRendCount(), 1);
    qsys::RendererPtr pRend2 = pMol2->beginRend()->second;
    EXPECT_STREQ(pRend2->getTypeName(), "simple");
    EXPECT_EQ(pRend2->getName(), LString("lines1"));

    // the camera and what it remembers: applying it hides the molecule again
    qsys::CameraPtr pCam2 = pScene2->getCameraRef("cam1");
    ASSERT_FALSE(pCam2.isnull());
    EXPECT_NEAR(pCam2->getZoom(), 123.0, 1e-9);
    EXPECT_EQ(pCam2->getVisSize(), nVis);
    pCam2->loadVisSettings(pScene2);
    EXPECT_FALSE(pMol2->isVisible());

    std::remove(path.c_str());
    pSM->destroyScene(pScene2->getUID());
    pSM->destroyScene(pScene->getUID());
}

// -*-Mode: C++;-*-
//
// The measurement entries of AtomIntrRenderer (distance, angle, torsion):
// their values, the JSON list the app reads, and a scene file round trip.
//

#include <gtest/gtest.h>
#include <common.h>
#include <cmath>
#include <cstdio>
#include <string>
#include <vector>
#include "molstr/MolAtom.hpp"
#include "molstr/MolCoord.hpp"
#include "molvis/AtomIntrRenderer.hpp"
#include "qsys/Scene.hpp"
#include "qsys/SceneManager.hpp"
#include "qsys/SceneXMLReader.hpp"
#include "qsys/SceneXMLWriter.hpp"

using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::ResidIndex;
using molvis::AtomIntrRenderer;
using qlib::LString;
using qlib::Vector4D;

namespace {

int addAtom(MolCoordPtr pMol, int resi, double x, double y)
{
    MolAtomPtr pAtom(MB_NEW MolAtom());
    pAtom->setChainName("A");
    pAtom->setResName("GLY");
    pAtom->setResIndex(ResidIndex(resi));
    pAtom->setName("CA");
    pAtom->setElementName("C");
    pAtom->setPos(Vector4D(x, y, 0.0));
    return pMol->appendAtom(pAtom);
}

/// Entry 0: distance by atom ID, the hypotenuse of a 3-4-5 triangle.
/// Entry 1: angle by selection, at the right-angled corner (residue 1).
/// Entry 2: torsion by position, +60 degrees (clockwise from the first to
/// the last point, seen along the central bond).
void expectEntries(AtomIntrRenderer *pRend)
{
    EXPECT_NEAR(pRend->getValue(0), 5.0, 1e-4);
    EXPECT_NEAR(pRend->getValue(1), 90.0, 1e-4);
    EXPECT_NEAR(pRend->getValue(2), 60.0, 1e-4);
    EXPECT_STREQ(pRend->getDefsJSON().c_str(),
                 "[{\"id\": 0,\"mode\": 1,\"a0\": \"A GLY 2 CA\",\"a1\": \"A GLY 3 CA\"},"
                 "{\"id\": 1,\"mode\": 2,\"a0\": \"resi 2\",\"a1\": \"resi 1\","
                 "\"a2\": \"resi 3\"},"
                 "{\"id\": 2,\"mode\": 3,\"a0\": \"(1.00,0.00,0.00)\","
                 "\"a1\": \"(0.00,0.00,0.00)\",\"a2\": \"(0.00,0.00,1.00)\","
                 "\"a3\": \"(0.50,0.87,1.00)\"}]");
}

}  // namespace

TEST(AtomIntrDefs, ValuesAndListSurviveASceneFile)
{
    qsys::SceneManager *pSM = qsys::SceneManager::getInstance();
    qsys::ScenePtr pScene = pSM->createScene();

    MolCoordPtr pMol(MB_NEW MolCoord());
    pMol->setPropStr("name", "mol1");
    // The first atom is deleted again, so that the atom IDs here differ from
    // those of the reloaded molecule: an entry must name its atoms by residue
    // and atom name in the file, not by ID.
    const int aidGone = addAtom(pMol, 99, 50.0, 50.0);
    addAtom(pMol, 1, 0.0, 0.0);
    const int aid2 = addAtom(pMol, 2, 3.0, 0.0);
    const int aid3 = addAtom(pMol, 3, 0.0, 4.0);
    ASSERT_TRUE(pMol->removeAtom(aidGone));
    pScene->addObject(pMol);
    pMol->forceEmbed();

    qsys::RendererPtr pRend = pMol->createRenderer("atomintr");
    AtomIntrRenderer *pIntr = dynamic_cast<AtomIntrRenderer *>(pRend.get());
    ASSERT_NE(pIntr, nullptr);
    ASSERT_EQ(pIntr->appendById(aid2, pMol->getUID(), aid3, false), 0);
    ASSERT_EQ(pIntr->appendAngleBySelStr("resi 2", "resi 1", "resi 3"), 1);
    const std::vector<Vector4D> pts = {
        Vector4D(1.0, 0.0, 0.0), Vector4D(0.0, 0.0, 0.0), Vector4D(0.0, 0.0, 1.0),
        Vector4D(0.5, std::sqrt(0.75), 1.0)};
    ASSERT_EQ(pIntr->appendByVecs(pts), 2);
    {
        SCOPED_TRACE("as defined");
        expectEntries(pIntr);
    }

    const std::string path = ::testing::TempDir() + "/atomintr_defs_test.qsc";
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
    std::remove(path.c_str());

    MolCoordPtr pMol2(pScene2->getObjectByName("mol1"), qlib::no_throw_tag());
    ASSERT_FALSE(pMol2.isnull());
    ASSERT_NE(pMol2->getAtom("A", ResidIndex(2), "CA")->getID(), aid2);
    ASSERT_EQ(pMol2->getRendCount(), 1);
    AtomIntrRenderer *pIntr2 =
        dynamic_cast<AtomIntrRenderer *>(pMol2->beginRend()->second.get());
    ASSERT_NE(pIntr2, nullptr);
    {
        SCOPED_TRACE("read back");
        expectEntries(pIntr2);
    }

    pSM->destroyScene(pScene2->getUID());
    pSM->destroyScene(pScene->getUID());
}

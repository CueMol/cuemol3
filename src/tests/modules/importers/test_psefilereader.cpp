// PSEFileReader: what a PyMOL session (.pse) carries over to the scene, and
// what it leaves out (reported by getWarnings, since read() goes on without it).
//
// tests/test_data/pse_reader_test.pse was saved by PyMOL 3.1 from:
//   load 1CRN.pdb, crn
//   create crn, crn, 1, 2
//   translate [1, 0, 0], crn, state=2
//   hide everything
//   show cartoon
//   show sticks, resi 1-5
//   cartoon tube, resi 20-30
//   distance d1, crn///1/N, crn///46/O
//   hide labels, d1
//   label crn///10/CA, "TEN"
//   select sel1, resi 1-10
//   set label_size, 20
//   set state, 2
//   show surface, resi 1-20
//   set transparency, 0.5, resi 1-10
//   create lig, crn and resi 1-5, 1, 1
//   alter lig, chain="L"
//   map_new m1, gaussian, 2.0, lig, 2
//   isomesh mesh1, m1, 1.0, lig, carve=2

#include <gtest/gtest.h>
#include <common.h>

#include <string>

#include "importers/PSEFileReader.hpp"
#include "qsys/SceneManager.hpp"
#include "qsys/Object.hpp"
#include "qsys/Renderer.hpp"
#include "qsys/style/StyleMgr.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/MolBond.hpp"
#include "molstr/SelCommand.hpp"
#include "molstr/MolRenderer.hpp"

namespace {

/// The test session read into a new scene; the scene is destroyed with it
struct ReadSession
{
    qsys::ScenePtr pScene;
    LString warnings;

    ReadSession()
    {
        pScene = qsys::SceneManager::getInstance()->createScene();
        importers::PSEFileReader r;
        r.setPath(LString(CUEMOL2_TEST_DATA_DIR) + "/pse_reader_test.pse");
        r.attach(pScene);
        r.read();
        r.detach();
        warnings = r.getWarnings();
    }
    ~ReadSession() { qsys::SceneManager::getInstance()->destroyScene(pScene->getUID()); }
};

}  // namespace

// The other states and a cartoon tube on a part of the cartoon (drawn as
// the ribbon) are named, while the molecule itself is still read.
TEST(PSEFileReaderTest, ReportsWhatItLeavesOut)
{
    ReadSession rs;
    const std::string warnings = rs.warnings.c_str();
    EXPECT_FALSE(rs.pScene->getObjectByName("crn").isnull());
    EXPECT_NE(warnings.find("crn (state 2 of 2)"), std::string::npos) << warnings;
    EXPECT_NE(warnings.find("tube (crn)"), std::string::npos) << warnings;
}

// The state the session shows is the one read, and a named selection is
// made in the scene (by atom names), for the PyM console to use.
TEST(PSEFileReaderTest, ReadsTheShownStateAndNamedSelections)
{
    ReadSession rs;
    molstr::MolCoordPtr pMol = rs.pScene->getObjectByNameAs<molstr::MolCoord>("crn");
    ASSERT_FALSE(pMol.isnull());
    // state 2 is state 1 moved by 1 A along x
    molstr::MolAtomPtr pCA = pMol->getAtom("A", molstr::ResidIndex(1), "CA");
    ASSERT_FALSE(pCA.isnull());
    EXPECT_NEAR(pCA->getPos().x(), 17.85, 0.01);

    const LString sel1 = qsys::StyleMgr::getInstance()->getStrData("sel", "sel1", rs.pScene->getUID());
    ASSERT_FALSE(sel1.isEmpty());
    // resi 1-10 of crn
    molstr::SelectionPtr pSel(new molstr::SelCommand(sel1));
    EXPECT_EQ(pMol->getAtomSize(pSel), 70);
}

// A measurement is a renderer named after it on a shown molecule (as the
// PyM console draws one), with its values hidden after `hide labels`; the
// labels are the console's `pym:labels`, so its commands reach them.
TEST(PSEFileReaderTest, MeasurementsAndLabelsAsTheConsoleMakesThem)
{
    ReadSession rs;
    qsys::ObjectPtr pMol = rs.pScene->getObjectByName("crn");
    ASSERT_FALSE(pMol.isnull());
    qsys::RendererPtr pMeas = pMol->getRendByName("d1");
    ASSERT_FALSE(pMeas.isnull());
    EXPECT_TRUE(pMeas->isVisible());
    bool bShow = true;
    ASSERT_TRUE(pMeas->getPropBool("showlabel", bShow));
    EXPECT_FALSE(bShow);
    EXPECT_FALSE(pMol->getRendByName("pym:labels").isnull());
}

// An atom's own transparency gives its surface patches a surface of their
// own, by the atoms shown (showsel); both are built from the same atoms, so
// the surface keeps one shape.
TEST(PSEFileReaderTest, PerAtomSurfaceTransparency)
{
    ReadSession rs;
    qsys::ObjectPtr pMol = rs.pScene->getObjectByName("crn");
    ASSERT_FALSE(pMol.isnull());
    qsys::RendererPtr pOpaque = pMol->getRendByName("pym:surface");
    qsys::RendererPtr pClear = pMol->getRendByName("pym:surface2");
    ASSERT_FALSE(pOpaque.isnull());
    ASSERT_FALSE(pClear.isnull());
    double alpha = 0.0;
    ASSERT_TRUE(pClear->getPropReal("alpha", alpha));
    EXPECT_NEAR(alpha, 0.5, 1.0e-6);
    molstr::MolRendererPtr pR1(pOpaque, qlib::no_throw_tag());
    molstr::MolRendererPtr pR2(pClear, qlib::no_throw_tag());
    ASSERT_FALSE(pR1.isnull());
    ASSERT_FALSE(pR2.isnull());
    EXPECT_EQ(pR1->getSelection()->toString(), pR2->getSelection()->toString());
}

// The session's bond orders are read, for the sticks to draw them (PyMOL's
// valence, on by default).
TEST(PSEFileReaderTest, BondOrdersFromTheSession)
{
    ReadSession rs;
    molstr::MolCoordPtr pMol = rs.pScene->getObjectByNameAs<molstr::MolCoord>("crn");
    ASSERT_FALSE(pMol.isnull());
    molstr::MolAtomPtr pC = pMol->getAtom("A", molstr::ResidIndex(1), "C");
    molstr::MolAtomPtr pO = pMol->getAtom("A", molstr::ResidIndex(1), "O");
    ASSERT_FALSE(pC.isnull());
    ASSERT_FALSE(pO.isnull());
    molstr::MolBond *pBond = pC->getBond(pO->getID());
    ASSERT_NE(pBond, nullptr);
    EXPECT_EQ(pBond->getType(), molstr::MolBond::DOUBLE);

}

// A map object becomes a DensityMap and a mesh of it a contour renderer on
// it, carved around the atoms PyMOL kept (found by their positions in the
// molecule that has them).
TEST(PSEFileReaderTest, MapsAndMeshes)
{
    ReadSession rs;
    qsys::ObjectPtr pMap = rs.pScene->getObjectByName("m1");
    ASSERT_FALSE(pMap.isnull());
    qsys::RendererPtr pMesh = pMap->getRendByName("mesh1");
    ASSERT_FALSE(pMesh.isnull());
    LString molname;
    ASSERT_TRUE(pMesh->getPropStr("bndry_molname", molname));
    EXPECT_EQ(molname, LString("lig"));
}

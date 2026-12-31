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
//
// tests/test_data/pse_ball_sizes.pse is its object lig alone, with what these
// would have saved written into the file:
//   as sticks, lig
//   show spheres, lig
//   alter lig///1/CB, name="HB"; elem="H"; vdw=1.2
//   alter lig///1/CA, vdw=1.0
//   set sphere_scale, 0.25
//   set sphere_scale, 0.1, elem H
//   set stick_radius, 0.1
//   set stick_ball, 1
//   set stick_ball_ratio, -5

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
#include "molstr/PaintScalar.hpp"
#include "molvis/BallStickRenderer.hpp"
#include "molvis/CPK2Renderer.hpp"

namespace {

/// The test session read into a new scene; the scene is destroyed with it
struct ReadSession
{
    qsys::ScenePtr pScene;
    LString warnings;

    explicit ReadSession(const char *file = "pse_reader_test.pse")
    {
        pScene = qsys::SceneManager::getInstance()->createScene();
        importers::PSEFileReader r;
        r.setPath(LString(CUEMOL2_TEST_DATA_DIR) + "/" + file);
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

// A ball and stick with small hydrogens: the spheres by vdw and sphere_scale,
// the atoms' own included, and the balls of the sticks by stick_ball.
TEST(PSEFileReaderTest, SphereAndBallSizes)
{
    ReadSession rs("pse_ball_sizes.pse");
    qsys::ObjectPtr pObj = rs.pScene->getObjectByName("lig");
    ASSERT_FALSE(pObj.isnull());
    molstr::MolCoordPtr pMol(pObj);
    auto atom = [&](const char *name) { return pMol->getAtom("L", molstr::ResidIndex(1), name); };

    qsys::RendererPtr pSph = pMol->getRendByName("pym:spheres");
    ASSERT_FALSE(pSph.isnull());
    double r = 0.0;
    ASSERT_TRUE(pSph->getPropReal("vdwr_N", r));
    EXPECT_NEAR(r, 1.55 * 0.25, 1.0e-4);
    molstr::ScalarSchemePtr pOwn = dynamic_cast<molvis::CPK2Renderer *>(pSph.get())->getVdwrScheme();
    pOwn->start(pMol, pSph.get());
    ASSERT_TRUE(pOwn->getAtomValue(atom("HB"), r));
    EXPECT_NEAR(r, 1.2 * 0.1, 1.0e-4);
    ASSERT_TRUE(pOwn->getAtomValue(atom("CA"), r));
    EXPECT_NEAR(r, 1.0 * 0.25, 1.0e-4);
    EXPECT_FALSE(pOwn->getAtomValue(atom("N"), r));
    pOwn->end();

    qsys::RendererPtr pStick = pMol->getRendByName("pym:sticks");
    ASSERT_FALSE(pStick.isnull());
    molstr::ScalarSchemePtr pBall = dynamic_cast<molvis::BallStickRenderer *>(pStick.get())->getSphrScheme();
    ASSERT_TRUE(pBall->getAtomValue(atom("N"), r));
    EXPECT_NEAR(r, 0.1 * 5 * 1.55, 1.0e-4);
    ASSERT_TRUE(pBall->getAtomValue(atom("HB"), r));
    EXPECT_NEAR(r, 0.1 * 5 * 1.2 * 0.4, 1.0e-4);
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

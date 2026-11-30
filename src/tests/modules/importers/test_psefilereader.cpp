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

#include <gtest/gtest.h>
#include <common.h>

#include <string>

#include "importers/PSEFileReader.hpp"
#include "qsys/SceneManager.hpp"
#include "qsys/Object.hpp"
#include "qsys/Renderer.hpp"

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

// The states after the first are named, while the molecule itself is
// still read.
TEST(PSEFileReaderTest, ReportsWhatItLeavesOut)
{
    ReadSession rs;
    const std::string warnings = rs.warnings.c_str();
    EXPECT_FALSE(rs.pScene->getObjectByName("crn").isnull());
    EXPECT_NE(warnings.find("crn (2 states)"), std::string::npos) << warnings;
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

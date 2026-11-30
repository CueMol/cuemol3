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

namespace {

/// Reads the test session into a new scene and returns the reader's warnings
LString readTestSession(int &rnObjects)
{
    qsys::ScenePtr pScene = qsys::SceneManager::getInstance()->createScene();
    importers::PSEFileReader r;
    r.setPath(LString(CUEMOL2_TEST_DATA_DIR) + "/pse_reader_test.pse");
    r.attach(pScene);
    r.read();
    r.detach();
    rnObjects = pScene->getObjectCount();
    const LString warnings = r.getWarnings();
    qsys::SceneManager::getInstance()->destroyScene(pScene->getUID());
    return warnings;
}

}  // namespace

// The states after the first and a setting with no CueMol counterpart are
// named, while the molecule itself is still read.
TEST(PSEFileReaderTest, ReportsWhatItLeavesOut)
{
    int nObjects = 0;
    const std::string warnings = readTestSession(nObjects).c_str();
    EXPECT_GE(nObjects, 1);
    EXPECT_NE(warnings.find("crn (2 states)"), std::string::npos) << warnings;
    EXPECT_NE(warnings.find("label_size"), std::string::npos) << warnings;
}

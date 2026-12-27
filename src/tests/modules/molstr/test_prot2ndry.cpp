// -*-Mode: C++;-*-
//
// Secondary structure assignment (MolCoord::calcProt2ndry), which every
// structure reader runs by default: the helices and strands it finds in
// crambin (1CRN). A change here changes every ribbon and cartoon.
//

#include <gtest/gtest.h>
#include <common.h>
#include <qlib/FileStream.hpp>
#include <qsys/Object.hpp>
#include <string>
#include "molstr/MolCoord.hpp"
#include "molstr/MolResidue.hpp"
#include "molstr/PDBFileReader.hpp"

using molstr::MolCoordPtr;
using molstr::MolResiduePtr;
using molstr::ResidIndex;
using qlib::LString;

namespace {

/// One character per residue of chain A, 1..nres: the first letter of
/// "secondary2" (H helix, G 3-10 helix, E strand), '-' where it is unset.
std::string secondaryString(MolCoordPtr pMol, int nres)
{
    std::string out;
    for (int i = 1; i <= nres; ++i) {
        LString val;
        MolResiduePtr pRes = pMol->getResidue("A", ResidIndex(i));
        if (!pRes.isnull()) pRes->getPropStr("secondary2", val);
        out += val.isEmpty() ? '-' : val.getAt(0);
    }
    return out;
}

}  // namespace

TEST(Prot2ndry, CrambinHelicesAndStrands)
{
    molstr::PDBFileReader reader;  // builds the secondary structure by default
    qlib::FileInStream fis;
    fis.open(LString(CUEMOL2_TEST_DATA_DIR "/1CRN.pdb"));
    MolCoordPtr pMol(reader.load(fis));
    fis.close();
    ASSERT_FALSE(pMol.isnull());

    // Two strands (2-3, 33-34), two alpha helices (7-17, 23-30) and one
    // 3-10 helix (42-44): the assignment DSSP gives for this entry, but for
    // the first helix ending one residue earlier.
    //                                 1         2         3         4
    //                        1234567890123456789012345678901234567890123456
    const std::string want = "-EE---HHHHHHHHHHH-----HHHHHHHH--EE-------GGG--";
    EXPECT_EQ(secondaryString(pMol, 46), want);
}

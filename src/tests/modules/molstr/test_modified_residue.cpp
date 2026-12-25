// A modified residue is part of the protein main chain. It is known by its
// residue name: without an entry in the data files it gets no type and no
// peptide link, so ribbons break there and the sequence shows no letter.
// An entry is either full (prot_top.xml + prot_props.xml, e.g. SEP) or has
// only the properties (prot_props.xml, e.g. CSO), with the atoms and bonds
// generated from the coordinates.

#include <gtest/gtest.h>
#include <common.h>

#include "molstr/MolCoord.hpp"
#include "molstr/MolResidue.hpp"
#include "molstr/PDBFileReader.hpp"
#include "molstr/TopparManager.hpp"

#include <qlib/StringStream.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>

#include <filesystem>
#include <string>
#include <utility>

using molstr::MolCoordPtr;
using molstr::MolResiduePtr;
using qlib::LString;

namespace {

// Backbone of PRO19-SEP20-ASP21 of 5K9P, with the SEP side chain.
// No LINK record: the peptide links must come from the topology.
const char *const PDB_TEXT =
    "ATOM    143  N   PRO A  19     -21.912   6.383  47.653  1.00 19.45           N\n"
    "ATOM    144  CA  PRO A  19     -21.386   7.550  48.393  1.00 22.15           C\n"
    "ATOM    145  C   PRO A  19     -22.342   8.761  48.441  1.00 18.51           C\n"
    "ATOM    146  O   PRO A  19     -22.325   9.533  49.399  1.00 17.92           O\n"
    "HETATM  150  N   SEP A  20     -23.183   8.916  47.425  1.00 18.33           N\n"
    "HETATM  151  CA  SEP A  20     -24.086  10.058  47.323  1.00 16.10           C\n"
    "HETATM  152  CB  SEP A  20     -24.474  10.322  45.841  1.00 17.85           C\n"
    "HETATM  153  OG  SEP A  20     -25.125   9.187  45.310  1.00 21.30           O\n"
    "HETATM  154  C   SEP A  20     -25.340   9.805  48.122  1.00 15.34           C\n"
    "HETATM  155  O   SEP A  20     -26.220  10.732  48.164  1.00 15.81           O\n"
    "HETATM  156  P   SEP A  20     -24.420   8.586  43.999  1.00 23.62           P\n"
    "HETATM  157  O1P SEP A  20     -24.319   9.769  42.942  1.00 25.48           O\n"
    "HETATM  158  O2P SEP A  20     -23.037   7.923  44.524  1.00 23.70           O\n"
    "HETATM  159  O3P SEP A  20     -25.455   7.443  43.593  1.00 26.43           O\n"
    "ATOM    160  N   ASP A  21     -25.501   8.611  48.712  1.00 16.67           N\n"
    "ATOM    161  CA  ASP A  21     -26.691   8.363  49.562  1.00 16.40           C\n"
    "ATOM    162  C   ASP A  21     -26.719   9.299  50.801  1.00 13.73           C\n"
    "ATOM    163  O   ASP A  21     -25.695   9.406  51.495  1.00 15.77           O\n"
    "END\n";

}  // namespace

TEST(ModifiedResidue, IsLinkedAminoAcid)
{
    // The suite's sysconfig does not load the topology files (see
    // test_nucl_sidech_mainch.cpp): read the files under test explicitly.
    const std::filesystem::path dataDir =
        std::filesystem::path(CUEMOL2_SYSCONFIG_PATH).parent_path();
    auto *pTM = molstr::TopparManager::getInstance();
    ASSERT_TRUE(pTM->readPrmTop((dataDir / "prot_top.xml").string().c_str(), "xml"));
    ASSERT_TRUE(pTM->readPrmTop((dataDir / "prot_props.xml").string().c_str(), "xml"));

    for (const char *nm : {"SEP", "TPO", "PTR"})
        EXPECT_TRUE(molstr::TopparManager::isAminoAcid(nm)) << nm;

    // The same coordinates serve for both kinds of entry: only the residue
    // name decides which one is used.
    const std::pair<const char *, const char *> cases[] = {{"SEP", "S"}, {"CSO", "C"}};
    for (const auto &[resn, letter] : cases) {
        SCOPED_TRACE(resn);
        std::string pdb(PDB_TEXT);
        for (size_t p = pdb.find("SEP"); p != std::string::npos; p = pdb.find("SEP", p + 3))
            pdb.replace(p, 3, resn);

        qsys::ScenePtr pScene = qsys::SceneManager::getInstance()->createScene();
        molstr::PDBFileReader reader;
        qlib::StrInStream ins(pdb.c_str(), static_cast<int>(pdb.size()));
        MolCoordPtr pMol(reader.load(ins));
        pScene->addObject(pMol);

        MolResiduePtr pPro = pMol->getResidue("A", molstr::ResidIndex(19));
        MolResiduePtr pMod = pMol->getResidue("A", molstr::ResidIndex(20));
        MolResiduePtr pAsp = pMol->getResidue("A", molstr::ResidIndex(21));
        ASSERT_FALSE(pPro.isnull() || pMod.isnull() || pAsp.isnull());

        LString single;
        EXPECT_TRUE(pMod->getPropStr("single", single));
        EXPECT_STREQ(single.c_str(), letter);
        EXPECT_STREQ(pMod->getPivotAtomName().c_str(), "CA");
        EXPECT_TRUE(pPro->isLinkedTo(pMod));
        EXPECT_TRUE(pMod->isLinkedTo(pAsp));

        qsys::SceneManager::getInstance()->destroyScene(pScene->getUID());
    }
}

// -*-Mode: C++;-*-
//
// Applying the topology dictionary (prot_top.xml) to a molecule: a standard
// residue gets the bonds the dictionary lists for it, whatever the
// distances between its atoms, and two residues are linked into a chain
// only when their linking atoms are close enough.
//

#include <gtest/gtest.h>
#include <common.h>
#include <string>
#include "molstr/MolAtom.hpp"
#include "molstr/MolBond.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/MolResidue.hpp"

using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolBond;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::MolResiduePtr;
using molstr::ResidIndex;
using qlib::Vector4D;

namespace {

void addAtom(MolCoordPtr pMol, const char *resn, int resi, const char *name, double x,
             double y)
{
    MolAtomPtr pAtom(MB_NEW MolAtom());
    pAtom->setChainName("A");
    pAtom->setResName(resn);
    pAtom->setResIndex(ResidIndex(resi));
    pAtom->setName(name);
    const char elem[2] = {name[0], '\0'};
    pAtom->setElementName(elem);
    pAtom->setPos(Vector4D(x, y, 0.0));
    pMol->appendAtom(pAtom);
}

/// A backbone residue whose atoms are 3 A apart -- twice a covalent bond,
/// so no distance rule would bond them -- starting at x0.
void addStretchedResidue(MolCoordPtr pMol, const char *resn, int resi, double x0)
{
    addAtom(pMol, resn, resi, "N", x0, 0.0);
    addAtom(pMol, resn, resi, "CA", x0 + 3.0, 0.0);
    addAtom(pMol, resn, resi, "C", x0 + 6.0, 0.0);
    addAtom(pMol, resn, resi, "O", x0 + 6.0, 3.0);
    if (std::string(resn) != "GLY") addAtom(pMol, resn, resi, "CB", x0 + 3.0, 3.0);
}

bool bonded(MolCoordPtr pMol, int resi1, const char *name1, int resi2, const char *name2)
{
    MolAtomPtr pA = pMol->getAtom("A", ResidIndex(resi1), name1);
    MolAtomPtr pB = pMol->getAtom("A", ResidIndex(resi2), name2);
    if (pA.isnull() || pB.isnull()) return false;
    for (MolCoord::BondIter it = pMol->beginBond(); it != pMol->endBond(); ++it) {
        MolBond *pBond = it->second;
        if ((pBond->getAtom1() == pA->getID() && pBond->getAtom2() == pB->getID()) ||
            (pBond->getAtom1() == pB->getID() && pBond->getAtom2() == pA->getID()))
            return true;
    }
    return false;
}

}  // namespace

TEST(TopologyDictionary, StandardResidueGetsItsDictionaryBondsWhateverTheDistances)
{
    MolCoordPtr pMol(MB_NEW MolCoord());
    addStretchedResidue(pMol, "ALA", 1, 0.0);
    pMol->applyTopology();

    EXPECT_TRUE(bonded(pMol, 1, "N", 1, "CA"));
    EXPECT_TRUE(bonded(pMol, 1, "CA", 1, "C"));
    EXPECT_TRUE(bonded(pMol, 1, "C", 1, "O"));
    EXPECT_TRUE(bonded(pMol, 1, "CA", 1, "CB"));
    // only the bonds of the dictionary: N and CB are as far apart as N and CA
    EXPECT_FALSE(bonded(pMol, 1, "N", 1, "CB"));
    EXPECT_EQ(pMol->getBondSize(), 4);
}

// Residue 2 starts 1.3 A after the C of residue 1 (a peptide bond);
// residue 3 starts 10 A after the C of residue 2 (a chain break).
TEST(TopologyDictionary, ResiduesAreLinkedOnlyAcrossAPeptideBondDistance)
{
    MolCoordPtr pMol(MB_NEW MolCoord());
    addStretchedResidue(pMol, "ALA", 1, 0.0);
    addStretchedResidue(pMol, "GLY", 2, 7.3);
    addStretchedResidue(pMol, "ALA", 3, 23.3);
    pMol->applyTopology();

    EXPECT_TRUE(bonded(pMol, 1, "C", 2, "N"));
    EXPECT_FALSE(bonded(pMol, 2, "C", 3, "N"));

    MolResiduePtr pRes1 = pMol->getResidue("A", ResidIndex(1));
    MolResiduePtr pRes2 = pMol->getResidue("A", ResidIndex(2));
    MolResiduePtr pRes3 = pMol->getResidue("A", ResidIndex(3));
    EXPECT_TRUE(pRes1->isLinkedTo(pRes2));
    EXPECT_FALSE(pRes2->isLinkedTo(pRes3));
}

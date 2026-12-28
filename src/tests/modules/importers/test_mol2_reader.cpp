// -*-Mode: C++;-*-
//
// Reading a SYBYL MOL2 file: what the atom and bond tables become. Until
// now only the content sniff of this reader was tested.
//

#include <gtest/gtest.h>
#include <common.h>
#include <qlib/StringStream.hpp>
#include <qsys/Object.hpp>
#include <string>
#include "importers/MOL2MolReader.hpp"
#include "molstr/ElemSym.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/MolBond.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/MolResidue.hpp"

using importers::MOL2MolReader;
using molstr::ElemSym;
using molstr::MolAtomPtr;
using molstr::MolBond;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using qlib::LString;

namespace {

MolCoordPtr readMol2(const std::string &text)
{
    MOL2MolReader reader;
    qlib::StrInStream ins(text.data(), static_cast<int>(text.size()));
    return MolCoordPtr(reader.load(ins));
}

MolAtomPtr atomNamed(MolCoordPtr pMol, const char *name)
{
    for (MolCoord::AtomIter it = pMol->beginAtom(); it != pMol->endAtom(); ++it)
        if (it->second->getName().equals(name)) return it->second;
    return MolAtomPtr();
}

/// The type of the bond between two named atoms, or -1 if there is none.
int bondType(MolCoordPtr pMol, const char *name1, const char *name2)
{
    MolAtomPtr pA = atomNamed(pMol, name1);
    MolAtomPtr pB = atomNamed(pMol, name2);
    if (pA.isnull() || pB.isnull()) return -1;
    for (MolCoord::BondIter it = pMol->beginBond(); it != pMol->endBond(); ++it) {
        MolBond *pBond = it->second;
        if ((pBond->getAtom1() == pA->getID() && pBond->getAtom2() == pB->getID()) ||
            (pBond->getAtom1() == pB->getID() && pBond->getAtom2() == pA->getID()))
            return pBond->getType();
    }
    return -1;
}

// Columns aligned with several spaces, as programs write them.
const char *const kLigand =
    "# a comment before the first section\n"
    "@<TRIPOS>MOLECULE\n"
    "LIG7\n"
    "    6     5     1     0     0\n"
    "SMALL\n"
    "USER_CHARGES\n"
    "\n"
    "@<TRIPOS>ATOM\n"
    "      1 C1          1.5000    0.0000   -2.2500 C.3       1 <0>        -0.1000\n"
    "      2 C1          2.5000    0.0000    0.0000 C.ar      1 <0>         0.0500\n"
    "      3 N1          3.5000    1.0000    0.0000 N.am      1 <0>        -0.6000\n"
    "      4 O1          4.5000    1.0000    0.0000 O.2       1 <0>        -0.5000\n"
    "      5 CL1         5.5000    1.0000    0.0000 Cl        1 <0>         0.0000\n"
    "      6 C2          6.5000    1.0000    0.0000 C.1       1 <0>         0.0000\n"
    "@<TRIPOS>BOND\n"
    "     1     1     2    1\n"
    "     2     2     3   am\n"
    "     3     3     4    2\n"
    "     4     2     5   ar\n"
    "     5     5     6    3\n";

}  // namespace

// The element comes from the SYBYL atom type (the part before the dot), a
// repeated atom name is made unique with a count prefix, the residue name
// "<0>" is replaced by the molecule name, and the bond table gives the
// bonds and their orders ("ar" and "am" are delocalized).
TEST(MOL2MolReader, AtomAndBondTablesOfASmallMolecule)
{
    MolCoordPtr pMol = readMol2(kLigand);
    ASSERT_FALSE(pMol.isnull());
    ASSERT_EQ(pMol->getAtomSize(), 6);

    MolAtomPtr pC1 = atomNamed(pMol, "C1");
    ASSERT_FALSE(pC1.isnull());
    EXPECT_EQ(pC1->getElement(), ElemSym::C);
    EXPECT_NEAR(pC1->getPos().x(), 1.5, 1e-4);
    EXPECT_NEAR(pC1->getPos().z(), -2.25, 1e-4);
    EXPECT_EQ(pC1->getResName(), LString("LIG7"));
    EXPECT_EQ(pC1->getResIndex().first, 1);

    // the second "C1" of the residue
    ASSERT_FALSE(atomNamed(pMol, "2C1").isnull());
    EXPECT_EQ(atomNamed(pMol, "N1")->getElement(), ElemSym::N);
    EXPECT_EQ(atomNamed(pMol, "O1")->getElement(), ElemSym::O);
    EXPECT_EQ(atomNamed(pMol, "CL1")->getElement(), ElemSym::Cl);

    EXPECT_EQ(bondType(pMol, "C1", "2C1"), MolBond::SINGLE);
    EXPECT_EQ(bondType(pMol, "2C1", "N1"), MolBond::DELOC);
    EXPECT_EQ(bondType(pMol, "N1", "O1"), MolBond::DOUBLE);
    EXPECT_EQ(bondType(pMol, "2C1", "CL1"), MolBond::DELOC);
    EXPECT_EQ(bondType(pMol, "CL1", "C2"), MolBond::TRIPLE);
    EXPECT_EQ(bondType(pMol, "C1", "O1"), -1);

    // a small molecule keeps the bonds of its file: its residue is marked
    // so that no topology is generated for it later
    LString noautogen;
    pC1->getParentResidue()->getPropStr("noautogen", noautogen);
    EXPECT_EQ(noautogen, LString("true"));
}

// In a PROTEIN (or NUCLEIC_ACID) molecule the residue field carries the
// residue number ("ALA12"): it is split into the name and the index, and
// atom names are unique per residue, not per molecule.
TEST(MOL2MolReader, ProteinResidueFieldIsSplitIntoNameAndIndex)
{
    const std::string text =
        "@<TRIPOS>MOLECULE\n"
        "pept\n"
        "    4     2     2\n"
        "PROTEIN\n"
        "NO_CHARGES\n"
        "@<TRIPOS>ATOM\n"
        "      1 N           0.0000    0.0000    0.0000 N.3       1 ALA12       0.0000\n"
        "      2 CA          1.4500    0.0000    0.0000 C.3       1 ALA12       0.0000\n"
        "      3 N          10.0000    0.0000    0.0000 N.3       2 GLY13       0.0000\n"
        "      4 CA         11.4500    0.0000    0.0000 C.3       2 GLY13       0.0000\n"
        "@<TRIPOS>BOND\n"
        "     1     1     2    1\n"
        "     2     3     4    1\n";

    MolCoordPtr pMol = readMol2(text);
    ASSERT_FALSE(pMol.isnull());
    ASSERT_EQ(pMol->getAtomSize(), 4);

    int nAla12 = 0, nGly13 = 0;
    for (MolCoord::AtomIter it = pMol->beginAtom(); it != pMol->endAtom(); ++it) {
        MolAtomPtr pAtom = it->second;
        // "N" and "CA" appear twice in the file and keep their names
        EXPECT_TRUE(pAtom->getName().equals("N") || pAtom->getName().equals("CA"))
            << pAtom->getName().c_str();
        if (pAtom->getResName().equals("ALA") && pAtom->getResIndex().first == 12) ++nAla12;
        if (pAtom->getResName().equals("GLY") && pAtom->getResIndex().first == 13) ++nGly13;
    }
    EXPECT_EQ(nAla12, 2);
    EXPECT_EQ(nGly13, 2);
}

// By default each compound of a file becomes a chain of its own: the first
// keeps the plain chain name, the later ones get a number prefix. (The
// first compound used to be passed on as model 0, which is refused, so
// no MOL2 file could be read with the default settings.) A script turns this
// off with load_as_chain.
TEST(MOL2MolReader, EachCompoundBecomesItsOwnChain)
{
    const std::string one =
        "@<TRIPOS>MOLECULE\n"
        "LIG\n"
        "    2     1     1\n"
        "SMALL\n"
        "NO_CHARGES\n"
        "@<TRIPOS>ATOM\n"
        "      1 C1          0.0000    0.0000    0.0000 C.3       1 LIG         0.0000\n"
        "      2 O1          1.4000    0.0000    0.0000 O.3       1 LIG         0.0000\n"
        "@<TRIPOS>BOND\n"
        "     1     1     2    1\n";

    MolCoordPtr pMol = readMol2(one + one);
    ASSERT_FALSE(pMol.isnull());
    EXPECT_EQ(pMol->getAtomSize(), 4);
    EXPECT_EQ(pMol->getChainSize(), 2);
    EXPECT_FALSE(pMol->getChain("A").isnull());
    EXPECT_FALSE(pMol->getChain("02_A").isnull());

    MOL2MolReader reader;
    qlib::LVariant var;
    ASSERT_TRUE(reader.getProperty("load_as_chain", var));
    EXPECT_TRUE(var.getBoolValue());
    EXPECT_TRUE(reader.hasPropDefault("load_as_chain"));
}

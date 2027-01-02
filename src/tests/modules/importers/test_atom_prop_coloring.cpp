// AtomPropColoring: an atom without the property gets no color and does not
// count for the automatic range.
#include <gtest/gtest.h>
#include <common.h>

#include "importers/AtomPropColoring.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/MolCoord.hpp"

using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolCoord;
using molstr::MolCoordPtr;

TEST(AtomPropColoring, AtomsWithoutTheValueHaveNoColorAndNoPartInTheRange)
{
    MolCoordPtr pMol(MB_NEW MolCoord());
    std::vector<MolAtomPtr> atoms;
    for (int i = 0; i < 3; ++i) {
        MolAtomPtr pAtom(MB_NEW MolAtom());
        pAtom->setChainName("A");
        pAtom->setResName("ALA");
        pAtom->setResIndex(molstr::ResidIndex(i + 1));
        pAtom->setName("CA");
        pMol->appendAtom(pAtom);
        atoms.push_back(pAtom);
    }
    atoms[0]->setAtomPropReal("disp", 5.0);
    atoms[1]->setAtomPropReal("disp", 9.0);  // atoms[2] has none: not a 0

    importers::AtomPropColoring col;
    col.setPropStr("propname", "disp");
    ASSERT_TRUE(col.start(pMol, nullptr));

    gfx::ColorPtr c;
    ASSERT_TRUE(col.getAtomColor(atoms[0], c));
    EXPECT_EQ(c->getCode() & 0xFFFFFF, 0x0000FFu);  // the lowest: lowcol
    ASSERT_TRUE(col.getAtomColor(atoms[1], c));
    EXPECT_EQ(c->getCode() & 0xFFFFFF, 0xFF0000u);
    EXPECT_FALSE(col.getAtomColor(atoms[2], c));

    // Without a name, as in older scenes: "col" is the color itself.
    atoms[0]->setAtomPropInt("col", int(0xFF123456u));
    importers::AtomPropColoring old;
    ASSERT_TRUE(old.start(pMol, nullptr));
    ASSERT_TRUE(old.getAtomColor(atoms[0], c));
    EXPECT_EQ(c->getCode() & 0xFFFFFF, 0x123456u);
    EXPECT_FALSE(old.getAtomColor(atoms[1], c));
}

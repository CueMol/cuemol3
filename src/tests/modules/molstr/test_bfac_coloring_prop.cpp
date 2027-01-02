// BfacColoring by an atom property: an atom without the property gets no color
// and does not count for the automatic range.
#include <gtest/gtest.h>
#include <common.h>

#include "molstr/BfacColoring.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/MolCoord.hpp"

using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolCoord;
using molstr::MolCoordPtr;

TEST(BfacColoringByProp, AtomsWithoutTheValueHaveNoColorAndNoPartInTheRange)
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

    molstr::BfacColoring col;
    col.setPropStr("mode", "prop");
    col.setPropStr("propname", "disp");
    ASSERT_TRUE(col.start(pMol, nullptr));

    gfx::ColorPtr c;
    ASSERT_TRUE(col.getAtomColor(atoms[0], c));
    EXPECT_EQ(c->getCode() & 0xFFFFFF, 0x0000FFu);  // the lowest: lowcol
    ASSERT_TRUE(col.getAtomColor(atoms[1], c));
    EXPECT_EQ(c->getCode() & 0xFFFFFF, 0xFF0000u);
    EXPECT_FALSE(col.getAtomColor(atoms[2], c));

}

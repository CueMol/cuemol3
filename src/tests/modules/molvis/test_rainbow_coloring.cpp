// -*-Mode: C++;-*-
//
// RainbowColoring: the hue runs from start_hue (240, blue) to end_hue (0,
// red) over the molecule, or over each chain on its own.
//

#include <gtest/gtest.h>
#include <common.h>
#include "molstr/MolAtom.hpp"
#include "molstr/MolCoord.hpp"
#include "molvis/RainbowColoring.hpp"

using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::ResidIndex;
using molvis::RainbowColoring;

namespace {

void addResidue(MolCoordPtr pMol, const char *chain, int resi)
{
    MolAtomPtr pAtom(MB_NEW MolAtom());
    pAtom->setChainName(chain);
    pAtom->setResName("ALA");
    pAtom->setResIndex(ResidIndex(resi));
    pAtom->setName("CA");
    pAtom->setElementName("C");
    pAtom->setPos(qlib::Vector4D(4.0 * resi, 0.0, 0.0));
    pMol->appendAtom(pAtom);
}

/// The colour of a residue as 0xRRGGBB
unsigned rgb(RainbowColoring &c, MolCoordPtr pMol, const char *chain, int resi)
{
    gfx::ColorPtr col;
    EXPECT_TRUE(c.getAtomColor(pMol->getAtom(chain, ResidIndex(resi), "CA"), col));
    if (col.isnull()) return 0;
    return (unsigned(col->r()) << 16) | (unsigned(col->g()) << 8) | unsigned(col->b());
}

}  // namespace

TEST(RainbowColoring, HueRunsOverTheMoleculeOrOverEachChain)
{
    MolCoordPtr pMol(MB_NEW MolCoord());
    for (const char *chain : {"A", "B", "C"})
        for (int resi = 1; resi <= 2; ++resi) addResidue(pMol, chain, resi);
    pMol->applyTopology();

    // one step per chain: hues 240, 120 and 0
    RainbowColoring c;
    c.setMode(RainbowColoring::RBC_MOL);
    c.setIncrMode(RainbowColoring::RBC_INCR_CHAIN);
    ASSERT_TRUE(c.start(pMol, nullptr));
    EXPECT_EQ(rgb(c, pMol, "A", 1), 0x0000FFu);
    EXPECT_EQ(rgb(c, pMol, "A", 2), 0x0000FFu);
    EXPECT_EQ(rgb(c, pMol, "B", 1), 0x00FF00u);
    EXPECT_EQ(rgb(c, pMol, "C", 2), 0xFF0000u);

    // one step per residue, starting over in each chain
    c.setMode(RainbowColoring::RBC_CHAIN);
    c.setIncrMode(RainbowColoring::RBC_INCR_RESID);
    ASSERT_TRUE(c.start(pMol, nullptr));
    EXPECT_EQ(rgb(c, pMol, "A", 1), 0x0000FFu);
    EXPECT_NE(rgb(c, pMol, "A", 2), 0x0000FFu);
    EXPECT_EQ(rgb(c, pMol, "C", 1), 0x0000FFu);
}

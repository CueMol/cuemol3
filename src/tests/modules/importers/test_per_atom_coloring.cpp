// PerAtomColoring: the colours stay on the same atoms through a save and
// read (QDF renumbers the atom IDs), and a table made from the CueMol default
// colouring keeps the element colours of the atoms it was not given.
#include <gtest/gtest.h>
#include <common.h>

#include <gfx/SolidColor.hpp>
#include <qlib/LDOM2Tree.hpp>
#include <qlib/StringStream.hpp>

#include "importers/PerAtomColoring.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/QdfMolReader.hpp"
#include "molstr/QdfMolWriter.hpp"
#include "molstr/SelCommand.hpp"

#include <string>

using importers::PerAtomColoring;
using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::ResidIndex;
using molstr::SelCommand;
using molstr::SelectionPtr;
using qlib::LString;

namespace {

void addAtom(MolCoordPtr pMol, const char *chain, int resid, const char *name, const char *elem)
{
    MolAtomPtr pAtom(MB_NEW MolAtom());
    pAtom->setChainName(chain);
    pAtom->setResName("ALA");
    pAtom->setResIndex(ResidIndex(resid));
    pAtom->setName(name);
    pAtom->setElementName(elem);
    pAtom->setPos(qlib::Vector4D(resid, 0.0, 0.0));
    pMol->appendAtom(pAtom);
}

SelectionPtr sel(const LString &expr)
{
    SelCommand *pCom = MB_NEW SelCommand();
    SelectionPtr pSel(pCom);
    EXPECT_TRUE(pCom->compile(expr)) << expr.c_str();
    return pSel;
}

/// ARGB code the coloring gives one atom (0 when none)
qlib::quint32 colourOf(PerAtomColoring &col, MolCoordPtr pMol, const char *chain, int resid, const char *name)
{
    MolAtomPtr pAtom = pMol->getAtom(chain, ResidIndex(resid), name);
    EXPECT_FALSE(pAtom.isnull()) << chain << resid << name;
    if (pAtom.isnull()) return 0;
    gfx::ColorPtr pCol;
    if (!col.getAtomColor(pAtom, pCol)) return 0;
    return pCol->getCode() | 0xFF000000U;
}

}  // namespace

TEST(PerAtomColoring, SameAtomsSameColoursAfterSaveAndRead)
{
    // Chain B first: QDF writes chains by name, so the IDs change on reading.
    MolCoordPtr pMol(MB_NEW MolCoord());
    for (const char *ch : {"B", "A"}) {
        for (int r = 1; r <= 3; ++r) {
            addAtom(pMol, ch, r, "N", "N");
            addAtom(pMol, ch, r, "CA", "C");
            addAtom(pMol, ch, r, "CB", "C");
        }
    }
    // A gap in the IDs, which the QDF reader closes up.
    ASSERT_TRUE(pMol->deleteAtoms(sel("chain B and resi 1 and name CB")));

    PerAtomColoring col;
    // From the default (solid) colouring: carbons only.
    col.initFrom(pMol);
    col.paint(pMol, sel("chain A and resi 2"), gfx::ColorPtr(MB_NEW gfx::SolidColor(255, 0, 0)));
    col.paint(pMol, sel("chain B and resi 3 and name CA"), gfx::ColorPtr(MB_NEW gfx::SolidColor(0, 0, 255)));

    const qlib::quint32 red = 0xFFFF0000U, blue = 0xFF0000FFU;
    const qlib::quint32 nitrogen = colourOf(col, pMol, "A", 1, "N");
    EXPECT_EQ(colourOf(col, pMol, "A", 2, "N"), red);
    EXPECT_EQ(colourOf(col, pMol, "B", 3, "CA"), blue);
    // N was not given a colour: its element colour, not the carbon's.
    EXPECT_NE(nitrogen, colourOf(col, pMol, "A", 1, "CA"));

    // Save the molecule and the coloring, read both back.
    qlib::LDom2Node node;
    col.writeTo2(&node);

    molstr::QdfMolWriter writer;
    writer.attach(qsys::ObjectPtr(pMol));
    qlib::StrOutStream outs;
    ASSERT_TRUE(writer.write(outs));
    writer.detach();
    outs.close();
    int nsize = 0;
    char *pData = outs.getData(nsize);
    const std::string image(pData, size_t(nsize));
    delete[] pData;

    MolCoordPtr pMol2(MB_NEW MolCoord());
    molstr::QdfMolReader reader;
    reader.attach(qsys::ObjectPtr(pMol2));
    qlib::StrInStream ins(image.data(), int(image.size()));
    ASSERT_TRUE(reader.read(ins));
    reader.detach();
    ASSERT_NE(pMol2->getAtom("A", ResidIndex(2), "N")->getID(), pMol->getAtom("A", ResidIndex(2), "N")->getID());

    PerAtomColoring col2;
    col2.readFrom2(&node);
    EXPECT_EQ(colourOf(col2, pMol2, "A", 2, "N"), red);
    EXPECT_EQ(colourOf(col2, pMol2, "A", 2, "CB"), red);
    EXPECT_EQ(colourOf(col2, pMol2, "B", 3, "CA"), blue);
    EXPECT_EQ(colourOf(col2, pMol2, "A", 1, "N"), nitrogen);
    EXPECT_EQ(col2.getEntryCount(pMol2), col.getEntryCount(pMol));
    // The first selected atom's colour, as an RGB code; -1 for no atom.
    EXPECT_EQ(col2.getColorCode(pMol2, sel("chain A and resi 2")), 0xFF0000);
    EXPECT_EQ(col2.getColorCode(pMol2, sel("chain C")), -1);
}

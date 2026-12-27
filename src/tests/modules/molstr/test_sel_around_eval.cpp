// -*-Mode: C++;-*-
//
// What the distance and residue operators of the selection language
// select: "around" leaves the seed atoms out, "expand" keeps them, "byres"
// completes the residues, and "around d [mol]" measures from the atoms of
// another molecule of the scene.
//

#include <gtest/gtest.h>
#include <common.h>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
#include <string>
#include "molstr/MolAtom.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/SelCommand.hpp"

using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::ResidIndex;
using molstr::SelCommand;
using molstr::SelectionPtr;
using qlib::Vector4D;

namespace {

void addAtom(MolCoordPtr pMol, int resid, const char *name, const Vector4D &pos)
{
    MolAtomPtr pAtom(MB_NEW MolAtom());
    pAtom->setChainName("A");
    pAtom->setResName("ALA");
    pAtom->setResIndex(ResidIndex(resid));
    pAtom->setName(name);
    pAtom->setElementName("C");
    pAtom->setPos(pos);
    pMol->appendAtom(pAtom);
}

/// A scene with two molecules.
///   "prot": residues 1-5, each N / CA / CB at (2r, 0), (2r, 0.5), (2r, 1.0)
///   "lig":  one atom 1.0 above CA of residue 3
struct Fixture
{
    qsys::ScenePtr pScene;
    MolCoordPtr pProt;
    MolCoordPtr pLig;

    Fixture()
    {
        pScene = qsys::SceneManager::getInstance()->createScene();

        pProt = MolCoordPtr(MB_NEW MolCoord());
        const char *names[] = {"N", "CA", "CB"};
        for (int r = 1; r <= 5; ++r)
            for (int k = 0; k < 3; ++k)
                addAtom(pProt, r, names[k], Vector4D(2.0 * r, 0.5 * k, 0.0));
        pProt->setName("prot");
        pScene->addObject(pProt);

        pLig = MolCoordPtr(MB_NEW MolCoord());
        addAtom(pLig, 1, "X", Vector4D(6.0, 0.5, 1.0));
        pLig->setName("lig");
        pScene->addObject(pLig);
    }

    ~Fixture() { qsys::SceneManager::getInstance()->destroyScene(pScene->getUID()); }

    /// The atoms of "prot" the expression selects, as "resid.name" in atom
    /// ID order (the order they were added in).
    std::string selected(const char *expr)
    {
        SelCommand *pCom = MB_NEW SelCommand();
        SelectionPtr pSel(pCom);
        EXPECT_TRUE(pCom->compile(expr, pScene->getUID())) << expr;

        std::string out;
        for (MolCoord::AtomIter it = pProt->beginAtom(); it != pProt->endAtom(); ++it) {
            MolAtomPtr pAtom = it->second;
            if (!pSel->isSelected(pAtom)) continue;
            if (!out.empty()) out += ' ';
            out += std::to_string(pAtom->getResIndex().first) + "." +
                   pAtom->getName().c_str();
        }
        return out;
    }
};

}  // namespace

TEST(SelAroundEval, AroundExpandAndByresSelectTheseAtoms)
{
    Fixture f;

    // N and CB of residue 3 are 0.5 from its CA; residues 2 and 4 are 2.0 away
    EXPECT_EQ(f.selected("resi 3 and name CA around 1.2"), "3.N 3.CB");
    EXPECT_EQ(f.selected("resi 3 and name CA expand 1.2"), "3.N 3.CA 3.CB");

    // 2.1 reaches every atom of residues 2 and 4; the seed is still left out
    EXPECT_EQ(f.selected("resi 3 and name CA around 2.1"),
              "2.N 2.CA 2.CB 3.N 3.CB 4.N 4.CA 4.CB");
    // byres completes residue 3 from the two atoms "around" left in it
    EXPECT_EQ(f.selected("byres (resi 3 and name CA around 1.2)"), "3.N 3.CA 3.CB");
}

TEST(SelAroundEval, AroundAnotherMoleculeMeasuresFromItsAtoms)
{
    Fixture f;

    // the atom of "lig" is 1.0 from 3.CA and 1.118 from 3.N and 3.CB
    EXPECT_EQ(f.selected("* around 1.05 [lig]"), "3.CA");
    EXPECT_EQ(f.selected("* around 1.2 [lig]"), "3.N 3.CA 3.CB");
    // a molecule the scene does not have selects nothing
    EXPECT_EQ(f.selected("* around 1.2 [nosuchmol]"), "");
}

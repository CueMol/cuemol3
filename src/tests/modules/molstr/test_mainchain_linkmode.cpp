// -*-Mode: C++;-*-
//
// MainChainRenderer::isLinked in the two link modes: cn (the link made by the
// topology) and ca (the backbone bonds through the CA atoms, or the residue
// numbers in a CA-only model).
//

#include <gtest/gtest.h>
#include <common.h>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
#include "molstr/MainChainRenderer.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/MolResidue.hpp"
#include "molstr/ResidIndex.hpp"

using molstr::MainChainRenderer;
using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::MolResiduePtr;
using molstr::ResidIndex;
using qlib::Vector4D;

namespace {

void addAtom(MolCoordPtr pMol, int resi, const char *name, double x)
{
    MolAtomPtr pAtom(MB_NEW MolAtom());
    pAtom->setChainName("A");
    pAtom->setResName("ALA");
    pAtom->setResIndex(ResidIndex(resi));
    pAtom->setName(name);
    const char elem[2] = {name[0], '\0'};
    pAtom->setElementName(elem);
    pAtom->setPos(Vector4D(x, 0.0, 0.0));
    pMol->appendAtom(pAtom);
}

/// A residue on the x axis: N at x0, C at x0+2.98 (so that the C-N distance
/// to the next residue, 4.31 further, is 1.33), CA at x0+dca.
void addResid(MolCoordPtr pMol, int resi, double dca)
{
    const double x0 = double(resi) * 4.31;
    addAtom(pMol, resi, "N", x0);
    addAtom(pMol, resi, "CA", x0 + dca);
    addAtom(pMol, resi, "C", x0 + 2.98);
}

MolResiduePtr resid(MolCoordPtr pMol, int resi)
{
    return pMol->getResidue("A", ResidIndex(resi));
}

void link(MolCoordPtr pMol, int r1, int r2)
{
    resid(pMol, r1)->setLinkNext(resid(pMol, r2));
}

struct Fixture
{
    qsys::ScenePtr pScene;
    MolCoordPtr pMol;
    qsys::RendererPtr pRend;
    MainChainRenderer *pMC = nullptr;

    Fixture() : pScene(qsys::SceneManager::getInstance()->createScene()), pMol(MB_NEW MolCoord()) {}

    /// Call after the atoms are added
    void attach()
    {
        pMol->setName("mol");
        pScene->addObject(pMol);
        pRend = pMol->createRenderer("trace");
        pMC = dynamic_cast<MainChainRenderer *>(pRend.get());
        ASSERT_NE(pMC, nullptr);
        pMC->setPivAtomName("CA");
    }

    ~Fixture()
    {
        const qlib::uid_t uid = pScene->getUID();
        pRend = qsys::RendererPtr();
        pMol = MolCoordPtr();
        pScene = qsys::ScenePtr();
        qsys::SceneManager::getInstance()->destroyScene(uid);
    }
};

}  // namespace

// The CA of residue 2 sits close to its N: N-CA 0.6, CA-C 2.38 (over the
// limit). The C-N links are all normal, so cn links everything and ca breaks
// after residue 2.
TEST(MainChainLinkModeTest, CaModeBreaksAtStretchedBackboneBond)
{
    Fixture f;
    addResid(f.pMol, 1, 1.46);
    addResid(f.pMol, 2, 0.60);
    addResid(f.pMol, 3, 1.46);
    link(f.pMol, 1, 2);
    link(f.pMol, 2, 3);
    f.attach();

    EXPECT_EQ(f.pMC->getLinkMode(), MainChainRenderer::LINK_CN);
    EXPECT_TRUE(f.pMC->isLinked(resid(f.pMol, 1), resid(f.pMol, 2)));
    EXPECT_TRUE(f.pMC->isLinked(resid(f.pMol, 2), resid(f.pMol, 3)));

    f.pMC->setLinkMode(MainChainRenderer::LINK_CA);
    EXPECT_TRUE(f.pMC->isLinked(resid(f.pMol, 1), resid(f.pMol, 2)));
    EXPECT_FALSE(f.pMC->isLinked(resid(f.pMol, 2), resid(f.pMol, 3)));
}

// A CA-only model has no link (no C and N to make one): cn links nothing, ca
// links the residues whose numbers follow each other.
TEST(MainChainLinkModeTest, CaModeLinksCaOnlyModelByResidueNumber)
{
    Fixture f;
    for (int resi : {1, 2, 3, 5})
        addAtom(f.pMol, resi, "CA", double(resi) * 3.8);
    f.attach();

    EXPECT_FALSE(f.pMC->isLinked(resid(f.pMol, 1), resid(f.pMol, 2)));

    f.pMC->setLinkMode(MainChainRenderer::LINK_CA);
    EXPECT_TRUE(f.pMC->isLinked(resid(f.pMol, 1), resid(f.pMol, 2)));
    EXPECT_TRUE(f.pMC->isLinked(resid(f.pMol, 2), resid(f.pMol, 3)));
    EXPECT_FALSE(f.pMC->isLinked(resid(f.pMol, 3), resid(f.pMol, 5)));
}

// DisoRenderer walks every residue of the molecule, so isLinked is asked about
// residues without a pivot atom, and about no residue at all.
TEST(MainChainLinkModeTest, NotLinkedWithoutPivotAtom)
{
    Fixture f;
    addResid(f.pMol, 1, 1.46);
    addAtom(f.pMol, 2, "O", 9.0);
    link(f.pMol, 1, 2);
    f.attach();

    for (int mode : {MainChainRenderer::LINK_CN, MainChainRenderer::LINK_CA}) {
        f.pMC->setLinkMode(mode);
        EXPECT_FALSE(f.pMC->isLinked(resid(f.pMol, 1), resid(f.pMol, 2)));
        EXPECT_FALSE(f.pMC->isLinked(MolResiduePtr(), resid(f.pMol, 1)));
    }
}

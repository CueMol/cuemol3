// -*-Mode: C++;-*-
//
// The undoable structure edits of MolAnlManager (chain rename, residue
// index shift and renumbering, bond make / remove, manual secondary
// structure): what each one changes, that it refuses a collision before
// changing anything, and that undo / redo take it back and reapply it.
//

#include <gtest/gtest.h>
#include <common.h>
#include <functional>
#include <string>
#include "molanl/MolAnlManager.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/MolBond.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/MolResidue.hpp"
#include "molstr/SelCommand.hpp"
#include "qsys/Scene.hpp"
#include "qsys/SceneManager.hpp"
#include "qsys/UndoManager.hpp"

using molanl::MolAnlManager;
using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolBond;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::MolResiduePtr;
using molstr::ResidIndex;
using molstr::SelCommand;
using molstr::SelectionPtr;
using qlib::LString;
using qlib::Vector4D;

namespace {

/// A scene holding one molecule: chain A residues 1-5 and chain B residues
/// 3, 7, 8, one CA each. The CA of a residue created with index i sits at
/// x = i (chain A) or x = 100 + i (chain B), so a residue can be told
/// apart after its chain or index changed.
class MolAnlEditTest : public ::testing::Test
{
protected:
    qsys::ScenePtr m_scene;
    MolCoordPtr m_mol;

    void SetUp() override
    {
        m_scene = qsys::SceneManager::getInstance()->createScene();
        m_mol = MolCoordPtr(MB_NEW MolCoord());
        for (int i = 1; i <= 5; ++i) addCa("A", i, i);
        for (int i : {3, 7, 8}) addCa("B", i, 100 + i);
        m_scene->addObject(m_mol);
    }

    void TearDown() override
    {
        m_mol = MolCoordPtr();
        qlib::uid_t uid = m_scene->getUID();
        m_scene = qsys::ScenePtr();
        qsys::SceneManager::getInstance()->destroyScene(uid);
    }

    int addCa(const char *chain, int resid, double x)
    {
        MolAtomPtr pAtom(MB_NEW MolAtom());
        pAtom->setChainName(chain);
        pAtom->setResName("ALA");
        pAtom->setResIndex(ResidIndex(resid));
        pAtom->setName("CA");
        pAtom->setElementName("C");
        pAtom->setPos(Vector4D(x, 0.0, 0.0));
        return m_mol->appendAtom(pAtom);
    }

    SelectionPtr sel(const char *expr)
    {
        SelCommand *pCom = MB_NEW SelCommand();
        SelectionPtr pSel(pCom);
        EXPECT_TRUE(pCom->compile(expr, m_scene->getUID())) << expr;
        return pSel;
    }

    /// Run one edit as one undo transaction.
    void txn(const std::function<void()> &edit)
    {
        qsys::UndoManager *pUM = m_scene->getUndoMgr();
        pUM->startTxn("edit");
        edit();
        pUM->commitTxn();
    }

    bool undo() { return m_scene->getUndoMgr()->undo(); }
    bool redo() { return m_scene->getUndoMgr()->redo(); }

    /// The residues of a chain as "index@x of its CA", in index order.
    std::string chain(const char *name)
    {
        std::string out;
        for (int i = -5; i <= 30; ++i) {
            MolAtomPtr pAtom = m_mol->getAtom(name, ResidIndex(i), "CA");
            if (pAtom.isnull()) continue;
            if (!out.empty()) out += ' ';
            out += std::to_string(i) + "@" +
                   std::to_string(static_cast<int>(pAtom->getPos().x() + 0.5));
        }
        return out;
    }

    /// The first letter of "secondary2" of chain A residues 1-5 ('-' unset).
    std::string secondary()
    {
        std::string out;
        for (int i = 1; i <= 5; ++i) {
            LString val;
            MolResiduePtr pRes = m_mol->getResidue("A", ResidIndex(i));
            if (!pRes.isnull()) pRes->getPropStr("secondary2", val);
            out += val.isEmpty() ? '-' : val.getAt(0);
        }
        return out;
    }

    int aid(const char *chn, int resid)
    {
        return m_mol->getAtom(chn, ResidIndex(resid), "CA")->getID();
    }

    static MolAnlManager *mgr() { return MolAnlManager::getInstance(); }
};

const char *const kChainA = "1@1 2@2 3@3 4@4 5@5";
const char *const kChainB = "3@103 7@107 8@108";

}  // namespace

TEST_F(MolAnlEditTest, ChainRenameMovesResiduesAndUndoBringsThemBack)
{
    txn([&] { EXPECT_TRUE(mgr()->changeChainName(m_mol, sel("chain A and resi 4:5"), "C")); });
    EXPECT_EQ(chain("A"), "1@1 2@2 3@3");
    EXPECT_EQ(chain("C"), "4@4 5@5");

    ASSERT_TRUE(undo());
    EXPECT_EQ(chain("A"), kChainA);
    EXPECT_EQ(chain("C"), "");

    ASSERT_TRUE(redo());
    EXPECT_EQ(chain("A"), "1@1 2@2 3@3");
    EXPECT_EQ(chain("C"), "4@4 5@5");
}

// A 2 and A 3 are selected; B already has a residue 3. The rename is
// refused as a whole: A 2, which had no collision, stays where it was.
TEST_F(MolAnlEditTest, ChainRenameOntoAnExistingResidueChangesNothing)
{
    EXPECT_THROW(mgr()->changeChainName(m_mol, sel("chain A and resi 2:3"), "B"),
                 qlib::RuntimeException);
    EXPECT_EQ(chain("A"), kChainA);
    EXPECT_EQ(chain("B"), kChainB);
}

// Shifting 3-5 up by one passes through indices the selection itself
// holds (4 and 5): that is allowed, and each residue keeps its atoms.
// Shifting them down by one would land on residue 2, which is not selected.
TEST_F(MolAnlEditTest, IndexShiftMayOverlapItselfButNotOtherResidues)
{
    txn([&] { EXPECT_TRUE(mgr()->shiftResIndex(m_mol, sel("chain A and resi 3:5"), true, 1)); });
    EXPECT_EQ(chain("A"), "1@1 2@2 4@3 5@4 6@5");
    EXPECT_EQ(chain("B"), kChainB);

    ASSERT_TRUE(undo());
    EXPECT_EQ(chain("A"), kChainA);

    EXPECT_THROW(mgr()->shiftResIndex(m_mol, sel("chain A and resi 3:5"), true, -1),
                 qlib::RuntimeException);
    EXPECT_EQ(chain("A"), kChainA);
}

// Renumbering closes the gaps: B 3, 7, 8 become 6, 7, 8 when numbered
// from 6 (one residue moves up, one stays, one stays), and 1, 2, 3 when
// numbered from 1 (all move down).
TEST_F(MolAnlEditTest, RenumberingClosesGapsInEitherDirection)
{
    txn([&] { EXPECT_TRUE(mgr()->renumResIndex(m_mol, sel("chain B"), false, 6)); });
    EXPECT_EQ(chain("B"), "6@103 7@107 8@108");

    ASSERT_TRUE(undo());
    EXPECT_EQ(chain("B"), kChainB);

    txn([&] { EXPECT_TRUE(mgr()->renumResIndex(m_mol, sel("chain B"), false, 1)); });
    EXPECT_EQ(chain("B"), "1@103 2@107 3@108");
    EXPECT_EQ(chain("A"), kChainA);

    ASSERT_TRUE(undo());
    EXPECT_EQ(chain("B"), kChainB);
}

// makeBond adds a persistent bond, listed in the JSON the bond editor
// reads; removeBond takes it out. Each is one undo step.
TEST_F(MolAnlEditTest, MakeAndRemoveBondAreOneUndoStepEach)
{
    const int a1 = aid("A", 1);
    const int b3 = aid("B", 3);
    const LString none("[]");
    const LString one = LString::format(
        "[[{\"aid\":%d,\"chain\":\"A\",\"resid\":\"1\",\"resn\":\"ALA\",\"aname\":\"CA\"},\n"
        "{\"aid\":%d,\"chain\":\"B\",\"resid\":\"3\",\"resn\":\"ALA\",\"aname\":\"CA\"}]\n]",
        a1, b3);
    ASSERT_EQ(mgr()->getNostdBondsJSON(m_mol), none);

    txn([&] { mgr()->makeBond(m_mol, a1, b3); });
    EXPECT_EQ(mgr()->getNostdBondsJSON(m_mol), one);

    txn([&] { mgr()->removeBond(m_mol, a1, b3); });
    EXPECT_EQ(mgr()->getNostdBondsJSON(m_mol), none);

    ASSERT_TRUE(undo());  // the removal
    EXPECT_EQ(mgr()->getNostdBondsJSON(m_mol), one);
    ASSERT_TRUE(undo());  // the making
    EXPECT_EQ(mgr()->getNostdBondsJSON(m_mol), none);
    ASSERT_TRUE(redo());
    EXPECT_EQ(mgr()->getNostdBondsJSON(m_mol), one);
}

// Setting the secondary structure by hand (type 2 = alpha helix) marks
// the selected residues; undo restores the assignment there was before.
TEST_F(MolAnlEditTest, ManualSecondaryStructureIsUndone)
{
    ASSERT_EQ(secondary(), "-----");

    txn([&] { mgr()->setProt2ndry(m_mol, sel("chain A and resi 2:4"), 2); });
    EXPECT_EQ(secondary(), "-HHH-");

    ASSERT_TRUE(undo());
    EXPECT_EQ(secondary(), "-----");
    ASSERT_TRUE(redo());
    EXPECT_EQ(secondary(), "-HHH-");
}

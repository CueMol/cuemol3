#include <gtest/gtest.h>
#include <common.h>
#include "molanl/MolAnlManager.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/MolAtom.hpp"
#include "molstr/SelCommand.hpp"
#include "qsys/SceneManager.hpp"
#include "qsys/Scene.hpp"

using molanl::MolAnlManager;
using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::ResidIndex;
using molstr::SelCommand;
using molstr::SelectionPtr;
using qlib::LString;
using qlib::Vector4D;

namespace {

int addAtom(MolCoordPtr pMol, const char *name, const char *elem, double x)
{
    MolAtomPtr pAtom(MB_NEW MolAtom());
    pAtom->setChainName("A");
    pAtom->setResName("XXX");
    pAtom->setResIndex(ResidIndex(1));
    pAtom->setName(name);
    pAtom->setElementName(elem);
    pAtom->setPos(Vector4D(x, 0.0, 0.0));
    return pMol->appendAtom(pAtom);
}

SelectionPtr allSel()
{
    return SelectionPtr(new SelCommand(LString("*")));
}

class ContactMapTest : public ::testing::Test
{
protected:
    qsys::ScenePtr m_scene;

    void SetUp() override
    {
        m_scene = qsys::SceneManager::getInstance()->createScene();
        m_scene->setName("contactMapTestScene");
    }

    void TearDown() override
    {
        if (!m_scene.isnull()) {
            qlib::uid_t uid = m_scene->getUID();
            m_scene = qsys::ScenePtr();
            qsys::SceneManager::getInstance()->destroyScene(uid);
        }
    }

    MolCoordPtr newMol(const char *name)
    {
        MolCoordPtr pMol(MB_NEW MolCoord());
        pMol->setName(name);
        m_scene->addObject(pMol);
        return pMol;
    }

    // calcAtomContact3JSON over two molecules, contacts within [0, 4] A
    static LString contacts(MolCoordPtr pMol1, MolCoordPtr pMol2)
    {
        return MolAnlManager::getInstance()->calcAtomContact3JSON(
            pMol1, allSel(), pMol2, allSel(), 0.0, 4.0, false, 100);
    }
};

}  // namespace

TEST_F(ContactMapTest, TwoMoleculesSameAtomCount)
{
    // mol1: N(0)  O(10)     mol2: O(3)  N(30)
    // The only pair within 4 A is mol1:N -- mol2:O.
    MolCoordPtr pMol1 = newMol("mol1");
    const int n1 = addAtom(pMol1, "N", "N", 0.0);
    addAtom(pMol1, "O", "O", 10.0);

    MolCoordPtr pMol2 = newMol("mol2");
    const int o2 = addAtom(pMol2, "O", "O", 3.0);
    addAtom(pMol2, "N", "N", 30.0);

    const LString expected = LString::format("[[%d,%d]]", n1, o2);
    EXPECT_STREQ(contacts(pMol1, pMol2).c_str(), expected.c_str());
}

TEST_F(ContactMapTest, FirstMoleculeLargerThanSecond)
{
    // mol1: N(0) O(1.5) N(20)     mol2: O(2.5)
    // Pairs within 4 A: mol1:N(0)--mol2:O and mol1:O(1.5)--mol2:O.
    MolCoordPtr pMol1 = newMol("mol1");
    const int a = addAtom(pMol1, "N1", "N", 0.0);
    const int b = addAtom(pMol1, "O1", "O", 1.5);
    addAtom(pMol1, "N2", "N", 20.0);

    MolCoordPtr pMol2 = newMol("mol2");
    const int c = addAtom(pMol2, "O", "O", 2.5);

    const LString expected = LString::format("[[%d,%d],[%d,%d]]", a, c, b, c);
    EXPECT_STREQ(contacts(pMol1, pMol2).c_str(), expected.c_str());
}

TEST_F(ContactMapTest, NoContactsGivesEmptyString)
{
    MolCoordPtr pMol1 = newMol("mol1");
    addAtom(pMol1, "N", "N", 0.0);
    MolCoordPtr pMol2 = newMol("mol2");
    addAtom(pMol2, "O", "O", 50.0);
    EXPECT_STREQ(contacts(pMol1, pMol2).c_str(), "");
}

// Within one molecule: a pair has one atom in each selection, lies in the
// distance range and is not covalently bonded.
TEST_F(ContactMapTest, OneMoleculePairsBetweenTwoSelections)
{
    MolCoordPtr pMol = newMol("mol");
    auto add = [&](int resi, const char *elem, double x, double y) {
        MolAtomPtr pAtom(MB_NEW MolAtom());
        pAtom->setChainName("A");
        pAtom->setResName("XXX");
        pAtom->setResIndex(ResidIndex(resi));
        pAtom->setName(elem);
        pAtom->setElementName(elem);
        pAtom->setPos(Vector4D(x, y, 0.0));
        return pMol->appendAtom(pAtom);
    };
    // Range [1.5, 4]: 1-2, 1-3, 2-4, 2-5 and 3-5 are 3 A apart, 3-6 is 3.2 A;
    // 1-6 (1.2 A) is too close; every other pair is farther than 4 A.
    const int a1 = add(1, "N", 0.0, 0.0);
    const int a2 = add(2, "C", 0.0, 3.0);
    const int a3 = add(3, "O", 3.0, 0.0);
    const int a4 = add(4, "O", 0.0, 6.0);
    const int a5 = add(5, "C", 3.0, 3.0);
    add(6, "O", 0.0, -1.2);

    SelectionPtr pSel1(MB_NEW SelCommand(LString("resi 1:2")));
    SelectionPtr pSel2(MB_NEW SelCommand(LString("resi 3:6")));
    MolAnlManager *pMgr = MolAnlManager::getInstance();
    auto between = [&](bool hbond, int nMax) {
        return std::string(
            pMgr->calcAtomContact2JSON(pMol, pSel1, pSel2, 1.5, 4.0, hbond, nMax).c_str());
    };
    auto pairs = [](std::initializer_list<std::pair<int, int>> list) {
        std::string s;
        for (const auto &p : list)
            s += (s.empty() ? "[" : ",") +
                 std::string(LString::format("[%d,%d]", p.first, p.second).c_str());
        return s + "]";
    };

    EXPECT_EQ(between(false, 100), pairs({{a1, a3}, {a2, a4}, {a2, a5}}));
    // without a second selection the partner is any atom, selected or not
    EXPECT_EQ(std::string(
                  pMgr->calcAtomContactJSON(pMol, pSel1, 1.5, 4.0, false, 100).c_str()),
              pairs({{a1, a2}, {a1, a3}, {a2, a4}, {a2, a5}}));
    // hydrogen bond candidates only: no pair with a carbon
    EXPECT_EQ(between(true, 100), pairs({{a1, a3}}));
    // nMax is the number of pairs kept, from the start of the list
    EXPECT_EQ(between(false, 1), pairs({{a1, a3}}));

    ASSERT_NE(pMol->makeBond(a2, a4, true), nullptr);
    EXPECT_EQ(between(false, 100), pairs({{a1, a3}, {a2, a5}}));
}

// The two selections may overlap. With every atom in the first selection
// and one atom in the second, the pairs are that atom's neighbours: here
// N1-N2, 3 A apart. (The pair used to be lost when the atom of the second
// selection came first in the molecule.)
TEST_F(ContactMapTest, OverlappingSelectionsKeepTheirPairs)
{
    MolCoordPtr pMol = newMol("mol");
    auto add = [&](int resi, double x) {
        MolAtomPtr pAtom(MB_NEW MolAtom());
        pAtom->setChainName("A");
        pAtom->setResName("XXX");
        pAtom->setResIndex(ResidIndex(resi));
        pAtom->setName("N");
        pAtom->setElementName("N");
        pAtom->setPos(Vector4D(x, 0.0, 0.0));
        return pMol->appendAtom(pAtom);
    };
    const int a1 = add(1, 0.0);
    const int a2 = add(2, 3.0);
    add(3, 6.0);

    MolAnlManager *pMgr = MolAnlManager::getInstance();
    SelectionPtr pAll(MB_NEW SelCommand(LString("*")));
    SelectionPtr pFirst(MB_NEW SelCommand(LString("resi 1")));
    const LString want = LString::format("[[%d,%d]]", a1, a2);
    EXPECT_STREQ(pMgr->calcAtomContact2JSON(pMol, pAll, pFirst, 1.0, 4.0, false, 100).c_str(),
                 want.c_str());
    EXPECT_STREQ(pMgr->calcAtomContact2JSON(pMol, pFirst, pAll, 1.0, 4.0, false, 100).c_str(),
                 want.c_str());
}

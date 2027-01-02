// Per-atom arrays addressed by atom ID (MolCoord::get/setPropArrayByID,
// setCrdArrayByID): what the Python package reads and writes molecules with.
#include <gtest/gtest.h>
#include <common.h>

#include <cmath>
#include <cstring>
#include <limits>
#include <vector>

#include "molstr/MolAtom.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/SelCommand.hpp"
#include <qlib/LByteArray.hpp>
#include <qlib/LExceptions.hpp>
#include <qsys/Scene.hpp>
#include <qsys/SceneManager.hpp>
#include <qsys/UndoManager.hpp>

using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::ResidIndex;
using qlib::LByteArrayPtr;
using qlib::Vector4D;

namespace {

LByteArrayPtr ids(const std::vector<qint32> &v)
{
    LByteArrayPtr p(MB_NEW qlib::LByteArray());
    p->initFrom(qlib::type_consts::QTC_INT32, static_cast<int>(v.size()), v.data());
    return p;
}

LByteArrayPtr reals(const std::vector<double> &v)
{
    LByteArrayPtr p(MB_NEW qlib::LByteArray());
    p->initFrom(qlib::type_consts::QTC_FLOAT64, static_cast<int>(v.size()), v.data());
    return p;
}

struct Fixture
{
    qsys::ScenePtr pScene = qsys::SceneManager::getInstance()->createScene();
    MolCoordPtr pMol{MB_NEW MolCoord()};
    std::vector<qint32> aid;

    Fixture()
    {
        for (int r = 1; r <= 3; ++r) {
            MolAtomPtr pAtom(MB_NEW MolAtom());
            pAtom->setChainName("A");
            pAtom->setResName("ALA");
            pAtom->setResIndex(ResidIndex(r));
            pAtom->setName("CA");
            pAtom->setElementName("C");
            pAtom->setPos(Vector4D(r, 0.0, 0.0));
            pAtom->setBfac(10.0 * r);
            aid.push_back(pMol->appendAtom(pAtom));
        }
        pScene->addObject(pMol);
        pMol->setModifiedFlag(false);
    }
    ~Fixture() { qsys::SceneManager::getInstance()->destroyScene(pScene->getUID()); }

    double at(const char *name, int i)
    {
        return pMol->getPropArrayByID(name, ids({aid[i]}))->getAtF(0);
    }
};

const double kNaN = std::numeric_limits<double>::quiet_NaN();

}  // namespace

// The values follow the order of the IDs; NaN stands for "no value" both ways;
// the edit is one undo step that also brings back an absent property.
TEST(MolArrayByID, PropertyWriteIsUndoableAndNaNMeansNoValue)
{
    Fixture f;
    qsys::UndoManager *pUM = f.pScene->getUndoMgr();
    f.pMol->getAtom(f.aid[0])->setAtomPropReal("disp", 7.0);

    pUM->startTxn("set");
    f.pMol->setPropArrayByID("disp", ids({f.aid[2], f.aid[0]}), reals({3.5, kNaN}));
    pUM->commitTxn();
    EXPECT_FALSE(f.pMol->getAtom(f.aid[0])->hasAtomProp("disp"));
    EXPECT_TRUE(std::isnan(f.at("disp", 0)));
    EXPECT_TRUE(std::isnan(f.at("disp", 1)));
    EXPECT_DOUBLE_EQ(f.at("disp", 2), 3.5);
    // Without the flag a scene file would refer to the original file instead
    // of embedding the molecule, and lose the values.
    EXPECT_TRUE(f.pMol->getModifiedFlag());

    ASSERT_TRUE(pUM->undo());
    EXPECT_DOUBLE_EQ(f.at("disp", 0), 7.0);
    EXPECT_FALSE(f.pMol->getAtom(f.aid[2])->hasAtomProp("disp"));
    ASSERT_TRUE(pUM->redo());
    EXPECT_DOUBLE_EQ(f.at("disp", 2), 3.5);
}

// A call that cannot be carried out for every atom changes none of them.
TEST(MolArrayByID, FailedCallsChangeNothing)
{
    Fixture f;
    const qint32 gone = f.aid[1];
    f.pMol->deleteAtoms(molstr::SelectionPtr(MB_NEW molstr::SelCommand("resi 2")));
    ASSERT_TRUE(f.pMol->getAtom(gone).isnull());

    EXPECT_THROW(f.pMol->setPropArrayByID("bfac", ids({f.aid[0], gone}), reals({1.0, 1.0})),
                 qlib::LException);
    EXPECT_THROW(f.pMol->setPropArrayByID("bfac", ids({f.aid[0], f.aid[2]}), reals({1.0, kNaN})),
                 qlib::LException);
    EXPECT_DOUBLE_EQ(f.at("bfac", 0), 10.0);

    EXPECT_THROW(f.pMol->setCrdArrayByID(ids({f.aid[0], gone}), reals({9, 9, 9, 9, 9, 9})),
                 qlib::LException);
    EXPECT_DOUBLE_EQ(f.pMol->getAtom(f.aid[0])->getPos().x(), 1.0);

    // a misspelled name is an error, not zeros
    EXPECT_THROW(f.pMol->getPropArrayByID("bfact", ids({f.aid[0]})), qlib::LException);
}

TEST(MolArrayByID, CoordinateWriteIsUndoable)
{
    Fixture f;
    qsys::UndoManager *pUM = f.pScene->getUndoMgr();
    pUM->startTxn("move");
    f.pMol->setCrdArrayByID(ids({f.aid[1]}), reals({4.0, 5.0, 6.0}));
    pUM->commitTxn();
    EXPECT_DOUBLE_EQ(f.pMol->getAtom(f.aid[1])->getPos().z(), 6.0);
    EXPECT_TRUE(f.pMol->getModifiedFlag());
    ASSERT_TRUE(pUM->undo());
    EXPECT_DOUBLE_EQ(f.pMol->getAtom(f.aid[1])->getPos().x(), 2.0);
}

// The copies a deletion keeps for undo carry the atom properties.
TEST(MolArrayByID, AtomPropComesBackWhenADeletionIsUndone)
{
    Fixture f;
    f.pMol->getAtom(f.aid[1])->setAtomPropReal("disp", 2.5);
    qsys::UndoManager *pUM = f.pScene->getUndoMgr();
    pUM->startTxn("delete");
    f.pMol->deleteAtoms(molstr::SelectionPtr(MB_NEW molstr::SelCommand("resi 2")));
    pUM->commitTxn();
    ASSERT_TRUE(pUM->undo());
    EXPECT_DOUBLE_EQ(f.at("disp", 1), 2.5);
}

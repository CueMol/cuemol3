#include <gtest/gtest.h>
#include <common.h>
#include "molstr/MolAtom.hpp"
#include "molstr/ElemSym.hpp"
#include <qlib/LPropEvent.hpp>

#include <set>

using molstr::MolAtom;
using molstr::MolBond;
using molstr::ResidIndex;
using molstr::ElemSym;
using qlib::Vector4D;
using qlib::Matrix4D;
using qlib::LString;

// The element is kept as an ID: a name is looked up without regard to case,
// and a name that is no element symbol gives XX.
TEST(MolAtomTest, ElementNameIsCaseInsensitiveAndUnknownIsXX)
{
    MolAtom atom;
    atom.setElementName("fe");
    EXPECT_EQ(atom.getElement(), (molstr::ElemID)ElemSym::Fe);
    EXPECT_EQ(atom.getElementName(), LString("Fe"));

    atom.setElementName("Qq");
    EXPECT_EQ(atom.getElement(), (molstr::ElemID)ElemSym::XX);
}

// ---- Transform matrix ----
// getPos() is the raw position seen through the matrix; the raw position
// itself is not changed by setting or resetting the matrix.

TEST(MolAtomTest, XformMatrixTranslatesPos)
{
    MolAtom atom;
    atom.setPos(Vector4D(1.0, 2.0, 3.0));

    // Build a translation matrix: shift by (10, 20, 30)
    Matrix4D m;
    m.aij(1, 4) = 10.0;
    m.aij(2, 4) = 20.0;
    m.aij(3, 4) = 30.0;

    atom.setXformMatrix(m);
    Vector4D r = atom.getPos();
    EXPECT_NEAR(r.x(), 11.0, 1e-9);
    EXPECT_NEAR(r.y(), 22.0, 1e-9);
    EXPECT_NEAR(r.z(), 33.0, 1e-9);

    Vector4D raw = atom.getRawPos();
    EXPECT_DOUBLE_EQ(raw.x(), 1.0);
    EXPECT_DOUBLE_EQ(raw.y(), 2.0);
    EXPECT_DOUBLE_EQ(raw.z(), 3.0);
}

TEST(MolAtomTest, ResetXformMatrixRestoresRawPos)
{
    MolAtom atom;
    atom.setPos(Vector4D(1.0, 2.0, 3.0));

    Matrix4D m;
    m.aij(1, 4) = 10.0;
    atom.setXformMatrix(m);
    atom.resetXformMatrix();

    Vector4D r = atom.getPos();
    EXPECT_DOUBLE_EQ(r.x(), 1.0);
    EXPECT_DOUBLE_EQ(r.y(), 2.0);
    EXPECT_DOUBLE_EQ(r.z(), 3.0);
}

// A transformed atom has no single answer to "set the position to p", so
// setPos() refuses; setRawPos() writes underneath the matrix.
TEST(MolAtomTest, SetPosThrowsWhenXformMatrixApplied)
{
    MolAtom atom;
    atom.setPos(Vector4D(1.0, 2.0, 3.0));

    Matrix4D m;
    m.aij(1, 4) = 10.0;
    atom.setXformMatrix(m);

    EXPECT_THROW(atom.setPos(Vector4D(0, 0, 0)), qlib::RuntimeException);
    EXPECT_DOUBLE_EQ(atom.getRawPos().x(), 1.0);

    atom.setRawPos(Vector4D(5.0, 2.0, 3.0));
    EXPECT_NEAR(atom.getPos().x(), 15.0, 1e-9);

    // the identity matrix is no transform
    atom.setXformMatrix(Matrix4D());
    atom.setPos(Vector4D(7.0, 0.0, 0.0));
    EXPECT_DOUBLE_EQ(atom.getPos().x(), 7.0);
}

// ---- Bond management ----
// An atom holds pointers to the bonds it takes part in (MolCoord owns them;
// see test_molcoord_bond.cpp) and finds them by the ID of the other atom.

TEST(MolAtomTest, BondIsFoundByTheOtherAtomID)
{
    MolAtom atom;
    atom.setID(0);

    // the atom may be either end of the bond
    MolBond first;
    first.setAtom1(0);
    first.setAtom2(3);
    MolBond second;
    second.setAtom1(5);
    second.setAtom2(0);

    EXPECT_TRUE(atom.addBond(&first));
    EXPECT_TRUE(atom.addBond(&second));
    EXPECT_EQ(atom.getBondCount(), 2);
    EXPECT_TRUE(atom.isBonded(3));
    EXPECT_FALSE(atom.isBonded(9));
    EXPECT_EQ(atom.getBond(3), &first);
    EXPECT_EQ(atom.getBond(5), &second);
    EXPECT_EQ(atom.getBond(99), nullptr);

    EXPECT_TRUE(atom.removeBond(&first));
    EXPECT_EQ(atom.getBondCount(), 1);
    EXPECT_FALSE(atom.isBonded(3));
    EXPECT_EQ(atom.getBond(5), &second);
    // a bond the atom does not hold
    EXPECT_FALSE(atom.removeBond(&first));
}

// One bond per pair of atoms: the same bond again, or another bond to the
// same atom (in either direction), is refused.
TEST(MolAtomTest, DuplicateBondNotAdded)
{
    MolAtom atom;
    atom.setID(0);

    MolBond bond;
    bond.setAtom1(0);
    bond.setAtom2(1);
    MolBond samePair;
    samePair.setAtom1(1);
    samePair.setAtom2(0);

    ASSERT_TRUE(atom.addBond(&bond));
    EXPECT_FALSE(atom.addBond(&bond));
    EXPECT_FALSE(atom.addBond(&samePair));
    EXPECT_EQ(atom.getBondCount(), 1);
    EXPECT_EQ(atom.getBond(1), &bond);
}

// ---- Anisotropic U ----

// The tensor is symmetric: six values are stored, and (i, j) and (j, i) are
// the same element. An atom has no tensor until one element is set.
TEST(MolAtomTest, AnisotropicUIsSymmetric)
{
    MolAtom atom;
    EXPECT_FALSE(atom.hasAnIsoU());

    atom.setU(0, 0, 0.1);
    EXPECT_TRUE(atom.hasAnIsoU());
    atom.setU(1, 1, 0.2);
    atom.setU(2, 2, 0.3);
    atom.setU(0, 1, 0.05);
    atom.setU(2, 0, 0.06);
    atom.setU(1, 2, 0.07);

    EXPECT_DOUBLE_EQ(atom.getU(0, 0), 0.1);
    EXPECT_DOUBLE_EQ(atom.getU(1, 1), 0.2);
    EXPECT_DOUBLE_EQ(atom.getU(2, 2), 0.3);
    EXPECT_DOUBLE_EQ(atom.getU(0, 1), 0.05);
    EXPECT_DOUBLE_EQ(atom.getU(1, 0), 0.05);
    EXPECT_DOUBLE_EQ(atom.getU(0, 2), 0.06);
    EXPECT_DOUBLE_EQ(atom.getU(2, 0), 0.06);
    EXPECT_DOUBLE_EQ(atom.getU(1, 2), 0.07);
    EXPECT_DOUBLE_EQ(atom.getU(2, 1), 0.07);
}

// ---- Copy constructor ----

TEST(MolAtomTest, CopyCtorCopiesProperties)
{
    MolAtom src;
    src.setName("CB");
    src.setChainName("B");
    src.setResName("GLY");
    src.setResIndex(ResidIndex(7, 'A'));
    src.setID(3);
    src.setElement(ElemSym::C);
    src.setPos(Vector4D(1.0, 2.0, 3.0));
    src.setBfac(15.0);
    src.setOcc(0.8);
    src.setConfID('A');
    src.setCName("CB1");
    src.setU(0, 0, 0.1);
    src.setU(1, 2, 0.2);

    MolAtom copy(src);

    EXPECT_EQ(copy.getName(), LString("CB"));
    EXPECT_EQ(copy.getChainName(), LString("B"));
    EXPECT_EQ(copy.getResName(), LString("GLY"));
    EXPECT_EQ(copy.getResIndex(), ResidIndex(7, 'A'));
    EXPECT_EQ(copy.getID(), 3);
    EXPECT_EQ(copy.getElement(), (molstr::ElemID)ElemSym::C);
    EXPECT_DOUBLE_EQ(copy.getBfac(), 15.0);
    EXPECT_FLOAT_EQ(copy.getOcc(), 0.8f);
    EXPECT_EQ(copy.getConfID(), 'A');
    EXPECT_EQ(copy.getCName(), LString("CB1"));
    Vector4D p = copy.getPos();
    EXPECT_DOUBLE_EQ(p.x(), 1.0);
    EXPECT_DOUBLE_EQ(p.y(), 2.0);
    EXPECT_DOUBLE_EQ(p.z(), 3.0);

    // the tensor is copied, not shared
    ASSERT_TRUE(copy.hasAnIsoU());
    EXPECT_DOUBLE_EQ(copy.getU(0, 0), 0.1);
    EXPECT_DOUBLE_EQ(copy.getU(2, 1), 0.2);
    copy.setU(0, 0, 0.9);
    EXPECT_DOUBLE_EQ(src.getU(0, 0), 0.1);
}

// A copy does not belong to the molecule of the source: it has no parent,
// and none of the bonds (which that molecule owns).
TEST(MolAtomTest, CopyCtorDoesNotCopyParentUID)
{
    MolAtom src;
    src.setID(0);
    src.setParentUID(999);
    MolBond bond;
    bond.setAtom1(0);
    bond.setAtom2(1);
    src.addBond(&bond);

    MolAtom copy(src);
    EXPECT_EQ(copy.getParentUID(), qlib::invalid_uid);
    EXPECT_EQ(copy.getBondCount(), 0);
}

// ---- formatMsg / toString ----

// "<chain> <residue name> <residue index> <atom name>[:<conformation>]",
// the form atoms are named in messages and in the log.
TEST(MolAtomTest, FormatMsgNamesTheAtom)
{
    MolAtom atom;
    atom.setChainName("A");
    atom.setResName("ALA");
    atom.setResIndex(ResidIndex(10));
    atom.setName("CA");
    EXPECT_STREQ(atom.formatMsg().c_str(), "A ALA 10 CA");

    atom.setResIndex(ResidIndex(10, 'C'));
    atom.setConfID('B');
    EXPECT_STREQ(atom.formatMsg().c_str(), "A ALA 10C CA:B");
    EXPECT_STREQ(atom.toString().c_str(), "A ALA 10C CA:B");
}

// ---- Lazily allocated scriptable-base storage ----
// The dynamic property table, the prop listener list and the default-flag
// table start unallocated; each must behave as empty until first written.

namespace {
struct NullPropListener : public qlib::LPropEventListener {
    void propChanged(qlib::LPropEvent &) override {}
};
}  // namespace

TEST(MolAtomTest, LazyBaseStorageActsEmptyUntilWritten)
{
    MolAtom atom;
    EXPECT_FALSE(atom.hasAtomProp("charge"));
    std::set<LString> names;
    EXPECT_EQ(atom.getAtomPropNames(names), 0);
    EXPECT_FALSE(atom.removeAtomProp("charge"));
    atom.setAtomPropInt("charge", 2);
    EXPECT_EQ(atom.getAtomPropInt("charge"), 2);
    EXPECT_TRUE(atom.removeAtomProp("charge"));
    EXPECT_FALSE(atom.hasAtomProp("charge"));

    NullPropListener lsnr;
    EXPECT_FALSE(atom.removePropListener(&lsnr));
    EXPECT_GE(atom.addPropListener(&lsnr), 0);
    EXPECT_TRUE(atom.removePropListener(&lsnr));

    EXPECT_FALSE(atom.hasPropDefault("no_such_prop"));
    atom.setDefaultPropFlag("no_such_prop", false);
    EXPECT_TRUE(atom.hasPropDefault("no_such_prop"));
    EXPECT_FALSE(atom.isPropDefault("no_such_prop"));
}

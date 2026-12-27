#include <gtest/gtest.h>
#include <common.h>
#include <string>
#include "molstr/MolResidue.hpp"
#include "molstr/MolAtom.hpp"

using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolResidue;
using molstr::MolResiduePtr;
using molstr::ResidIndex;
using qlib::LString;

namespace {

// An atom whose parent, residue index and chain match a residue that has
// only setParentUID(invalid_uid) applied (appendAtom() asserts they agree).
MolAtomPtr makeAtom(const char *name, int id, char conf = '\0')
{
    MolAtomPtr p(new MolAtom());
    p->setName(name);
    p->setID(id);
    p->setConfID(conf);
    p->setParentUID(qlib::invalid_uid);
    p->setResIndex(ResidIndex(0));
    p->setChainName("");
    return p;
}

/// The atom table as "name=id name=id ...", in iteration order.
std::string atomTable(const MolResidue &res)
{
    std::string out;
    for (auto it = res.atomBegin(); it != res.atomEnd(); ++it) {
        if (!out.empty())
            out += " ";
        out += it->first.c_str();
        out += "=" + std::to_string(it->second);
    }
    return out;
}

}  // namespace

// The index a script sees is the number alone or the number with the
// insertion code; setting the number alone clears the insertion code.
TEST(MolResidueTest, ScriptIndexIsNumberOrNumberWithInsertionCode)
{
    MolResidue res;
    res.setStrIndex("15A");
    EXPECT_EQ(res.getIndex(), ResidIndex(15, 'A'));
    EXPECT_EQ(res.getScrIndex(), 15);
    EXPECT_EQ(res.getStrIndex(), LString("15A"));

    res.setScrIndex(7);
    EXPECT_EQ(res.getIndex(), ResidIndex(7));
    EXPECT_EQ(res.getStrIndex(), LString("7"));
}

// ---- Atom operations ----

// A residue maps atom names to atom IDs, and lists them in name order
// whatever order they were appended in.
TEST(MolResidueTest, AtomsAreFoundByNameAndListedInNameOrder)
{
    MolResidue res;
    res.setParentUID(qlib::invalid_uid);
    EXPECT_TRUE(res.appendAtom(makeAtom("N", 3)));
    EXPECT_TRUE(res.appendAtom(makeAtom("CB", 2)));
    EXPECT_TRUE(res.appendAtom(makeAtom("CA", 5)));

    EXPECT_EQ(res.getAtomSize(), 3);
    EXPECT_EQ(res.getAtomID("CA"), 5);
    EXPECT_EQ(res.getAtomID("N"), 3);
    EXPECT_EQ(res.getAtomID("O"), -1);
    EXPECT_EQ(res.getAtomID(""), -1);
    EXPECT_EQ(atomTable(res), "CA=5 CB=2 N=3");

    EXPECT_TRUE(res.removeAtom("CB"));
    EXPECT_EQ(atomTable(res), "CA=5 N=3");
    EXPECT_EQ(res.getAtomID("CB"), -1);
    EXPECT_FALSE(res.removeAtom("CB"));
}

TEST(MolResidueTest, AppendDuplicateAtomReturnsFalse)
{
    MolResidue res;
    res.setParentUID(qlib::invalid_uid);
    res.appendAtom(makeAtom("CA", 1));
    EXPECT_FALSE(res.appendAtom(makeAtom("CA", 2)));
    EXPECT_EQ(res.getAtomSize(), 1);
    // the atom that was there first stays
    EXPECT_EQ(res.getAtomID("CA"), 1);
}

// ---- Alternate conformations ----

// Each conformation of an atom is an entry of its own ("CA:A", "CA:B"),
// found by name and conformation ID.
TEST(MolResidueTest, AltConfsAreSeparateEntries)
{
    MolResidue res;
    res.setParentUID(qlib::invalid_uid);
    EXPECT_TRUE(res.appendAtom(makeAtom("CA", 1, 'A')));
    EXPECT_TRUE(res.appendAtom(makeAtom("CA", 2, 'B')));
    EXPECT_TRUE(res.appendAtom(makeAtom("CB", 3)));
    EXPECT_FALSE(res.appendAtom(makeAtom("CA", 4, 'A')));

    EXPECT_EQ(atomTable(res), "CA:A=1 CA:B=2 CB=3");
    EXPECT_EQ(res.getAtomID("CA", 'A'), 1);
    EXPECT_EQ(res.getAtomID("CA", 'B'), 2);
    EXPECT_EQ(res.getAtomID("CA", 'C'), -1);

    std::set<char> confs;
    EXPECT_EQ(res.getAltConfs("CA", confs), 2);
    EXPECT_EQ(confs, (std::set<char>{'A', 'B'}));

    // an atom without alternate conformations has none to list
    confs.clear();
    EXPECT_EQ(res.getAltConfs("CB", confs), 0);
    EXPECT_TRUE(confs.empty());
}

// Removing with a conformation ID takes that entry only; removing by the
// name alone takes every conformation of the atom.
TEST(MolResidueTest, RemoveAtomTakesOneConformationOrAll)
{
    MolResidue res;
    res.setParentUID(qlib::invalid_uid);
    res.appendAtom(makeAtom("CA", 1, 'A'));
    res.appendAtom(makeAtom("CA", 2, 'B'));
    res.appendAtom(makeAtom("CA", 3, 'C'));
    res.appendAtom(makeAtom("CB", 4));

    EXPECT_TRUE(res.removeAtom("CA", 'B'));
    EXPECT_FALSE(res.removeAtom("CA", 'B'));
    EXPECT_EQ(atomTable(res), "CA:A=1 CA:C=3 CB=4");

    EXPECT_TRUE(res.removeAtom("CA"));
    EXPECT_EQ(atomTable(res), "CB=4");
}

// ---- String properties ----

TEST(MolResidueTest, PropStrIsSetOverwrittenListedAndRemoved)
{
    MolResidue res;
    LString val("untouched");
    EXPECT_FALSE(res.getPropStr("color", val));
    EXPECT_EQ(val, LString("untouched"));
    std::set<LString> names;
    EXPECT_EQ(res.getResPropNames(names), 0);
    EXPECT_TRUE(names.empty());

    res.setPropStr("color", "red");
    res.setPropStr("single", "A");
    res.setPropStr("color", "blue");
    EXPECT_TRUE(res.getPropStr("color", val));
    EXPECT_EQ(val, LString("blue"));
    EXPECT_EQ(res.getResPropNames(names), 2);
    EXPECT_EQ(names, (std::set<LString>{"color", "single"}));

    EXPECT_TRUE(res.removePropStr("color"));
    EXPECT_FALSE(res.getPropStr("color", val));
    EXPECT_FALSE(res.removePropStr("color"));
    EXPECT_TRUE(res.getPropStr("single", val));
    EXPECT_EQ(val, LString("A"));
}

// ---- Link ----

// The link runs one way, to the next residue only.
TEST(MolResidueTest, IsLinkedToTheNextResidueOnly)
{
    MolResiduePtr pRes(new MolResidue());
    MolResiduePtr pNext(new MolResidue());
    MolResiduePtr pOther(new MolResidue());
    EXPECT_FALSE(pRes->isLinkedTo(pNext));

    pRes->setLinkNext(pNext);
    EXPECT_TRUE(pRes->isLinkedTo(pNext));
    EXPECT_FALSE(pRes->isLinkedTo(pOther));
    EXPECT_FALSE(pRes->isLinkedTo(MolResiduePtr()));
    EXPECT_FALSE(pNext->isLinkedTo(pRes));
}

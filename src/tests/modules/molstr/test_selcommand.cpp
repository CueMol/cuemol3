// -*-Mode: C++;-*-
//
// What a compiled selection selects: one case for each kind of term and
// operator, on a molecule small enough to list the selected atoms. Which
// expressions compile, and their canonical text, is test_sel_grammar.cpp;
// the distance and residue operators are test_sel_around_eval.cpp.
//

#include <gtest/gtest.h>
#include <common.h>
#include <string>
#include "molstr/MolAtom.hpp"
#include "molstr/MolCoord.hpp"
#include "molstr/MolResidue.hpp"
#include "molstr/SelCommand.hpp"

using molstr::MolAtom;
using molstr::MolAtomPtr;
using molstr::MolCoord;
using molstr::MolCoordPtr;
using molstr::ResidIndex;
using molstr::SelCommand;
using qlib::LString;

namespace {

struct AtomDef
{
    const char *chain;
    int resid;
    const char *resn;
    const char *name;
    char conf;
    const char *elem;
    double bfac;
    double occ;
};

// Atom IDs are 0-4, in this order. Residue A1 is marked as a helix.
const AtomDef kAtoms[] = {
    {"A", 1, "ALA", "N", '\0', "N", 10.0, 1.0},
    {"A", 1, "ALA", "CA", '\0', "C", 20.0, 1.0},
    {"A", 2, "GLY", "CA", 'A', "C", 30.0, 0.5},
    {"A", 2, "GLY", "CA", 'B', "C", 30.0, 0.5},
    {"B", 10, "HOH", "O", '\0', "O", 50.0, 1.0},
};

const char *const kAll = "A1.N A1.CA A2.CA:A A2.CA:B B10.O";

MolCoordPtr makeMol()
{
    MolCoordPtr pMol(MB_NEW MolCoord());
    for (const AtomDef &def : kAtoms) {
        MolAtomPtr pAtom(MB_NEW MolAtom());
        pAtom->setChainName(def.chain);
        pAtom->setResIndex(ResidIndex(def.resid));
        pAtom->setResName(def.resn);
        pAtom->setName(def.name);
        pAtom->setConfID(def.conf);
        pAtom->setElementName(def.elem);
        pAtom->setBfac(def.bfac);
        pAtom->setOcc(def.occ);
        EXPECT_GE(pMol->appendAtom(pAtom), 0) << def.name;
    }
    pMol->getResidue("A", ResidIndex(1))->setPropStr("secondary", "helix");
    return pMol;
}

/// The atoms the selection selects, as "<chain><resid>.<name>[:<conf>]" in
/// atom ID order.
std::string selected(MolCoordPtr pMol, SelCommand &sel)
{
    std::string out;
    for (MolCoord::AtomIter it = pMol->beginAtom(); it != pMol->endAtom(); ++it) {
        MolAtomPtr pAtom = it->second;
        if (!sel.isSelected(pAtom))
            continue;
        if (!out.empty())
            out += " ";
        out += pAtom->getChainName().c_str();
        out += std::to_string(pAtom->getResIndex().first);
        out += ".";
        out += pAtom->getName().c_str();
        if (pAtom->getConfID() != '\0') {
            out += ":";
            out += pAtom->getConfID();
        }
    }
    return out;
}

struct Case
{
    const char *expr;
    const char *atoms;
};

void expectSelected(const Case *pBegin, const Case *pEnd)
{
    MolCoordPtr pMol = makeMol();
    for (const Case *p = pBegin; p != pEnd; ++p) {
        SelCommand sel;
        ASSERT_TRUE(sel.compile(p->expr)) << p->expr;
        EXPECT_EQ(selected(pMol, sel), p->atoms) << p->expr;
    }
}

}  // namespace

TEST(SelCommandEval, EachKindOfTermSelectsItsAtoms)
{
    const Case cases[] = {
        {"all", kAll},
        {"none", ""},

        // --- names: plain, quoted, regular expression, with a conformation ---
        {"name CA", "A1.CA A2.CA:A A2.CA:B"},
        {"name N,O", "A1.N B10.O"},
        {"name \"CA\"", "A1.CA A2.CA:A A2.CA:B"},
        {"name /^C/", "A1.CA A2.CA:A A2.CA:B"},
        {"name CA:B", "A2.CA:B"},
        {"chain B", "B10.O"},
        {"resn GLY", "A2.CA:A A2.CA:B"},
        {"elem C", "A1.CA A2.CA:A A2.CA:B"},
        // "null" is the atoms that have no alternate conformation
        {"alt A", "A2.CA:A"},
        {"alt null", "A1.N A1.CA B10.O"},

        // --- numbers: both ends of a range are included ---
        {"resi 2:10", "A2.CA:A A2.CA:B B10.O"},
        {"resi 1,10", "A1.N A1.CA B10.O"},
        {"aid 1:2", "A1.CA A2.CA:A"},

        // --- chain.residue.atom ---
        {"A.1.*", "A1.N A1.CA"},
        {"*.*.CA", "A1.CA A2.CA:A A2.CA:B"},
        {"A.2:10.CA", "A2.CA:A A2.CA:B"},

        // --- comparisons are strict ---
        {"bfac > 20", "A2.CA:A A2.CA:B B10.O"},
        {"bfac < 20", "A1.N"},
        {"bfac = 20", "A1.CA"},
        {"occ < 1", "A2.CA:A A2.CA:B"},

        // --- a string property of the residue ---
        {"rprop secondary=helix", "A1.N A1.CA"},
        {"rprop secondary=sheet", ""},
        {"rprop nosuchprop=helix", ""},

        // --- logic: not > and > or ---
        {"not name CA", "A1.N B10.O"},
        {"name CA and chain A and resi 1", "A1.CA"},
        {"name N or name O", "A1.N B10.O"},
        {"name N or name CA and resi 2", "A1.N A2.CA:A A2.CA:B"},
        {"not name CA and chain A", "A1.N"},
    };
    expectSelected(std::begin(cases), std::end(cases));
}

// The tritium SelectionBuilder (h3-kit/selection/SelectionBuilder.tsx)
// composes a term as `keyword value`, quotes chain values, and negates by
// wrapping in `not (...)`. The strings it emits must keep their meaning, or
// the UI builds expressions that select something else.
TEST(SelCommandEval, SelectionBuilderStringsKeepTheirMeaning)
{
    const Case cases[] = {
        {"chain 'A'", "A1.N A1.CA A2.CA:A A2.CA:B"},
        {"not (resn HOH)", "A1.N A1.CA A2.CA:A A2.CA:B"},
        {"chain 'A' and not (resn GLY)", "A1.N A1.CA"},
    };
    expectSelected(std::begin(cases), std::end(cases));
}

// A selection with no expression is "empty", which stands for no
// restriction: it selects every atom, and is written as an empty string.
TEST(SelCommandTest, EmptySelectionSelectsEveryAtom)
{
    MolCoordPtr pMol = makeMol();
    SelCommand fresh;
    SelCommand fromEmptyText("");
    for (SelCommand *pSel : {&fresh, &fromEmptyText}) {
        EXPECT_TRUE(pSel->isEmpty());
        EXPECT_STREQ(pSel->toString().c_str(), "");
        EXPECT_STREQ(pSel->dumpNodes().c_str(), "(null)");
        EXPECT_EQ(selected(pMol, *pSel), kAll);
    }

    // "all" and "none" are expressions, not the empty selection
    EXPECT_FALSE(SelCommand("all").isEmpty());
    EXPECT_FALSE(SelCommand("none").isEmpty());
}

// toString() gives back the text as it was typed, not the canonical form,
// and a selection is always convertible to a string (it is stored as one).
TEST(SelCommandTest, KeepsTheTextItWasCompiledFrom)
{
    SelCommand sel("n; CA  &  chain A");
    EXPECT_FALSE(sel.isEmpty());
    EXPECT_STREQ(sel.toString().c_str(), "n; CA  &  chain A");
    EXPECT_STREQ(sel.dumpNodes().c_str(), "(name CA) and (chain A)");
    EXPECT_TRUE(sel.isStrConv());
}

TEST(SelCommandTest, CompileReplacesTheExpression)
{
    MolCoordPtr pMol = makeMol();
    SelCommand sel("chain A");

    EXPECT_TRUE(sel.compile("chain B"));
    EXPECT_STREQ(sel.toString().c_str(), "chain B");
    EXPECT_EQ(selected(pMol, sel), "B10.O");

    // an empty text compiles, to the empty selection
    EXPECT_TRUE(sel.compile(""));
    EXPECT_TRUE(sel.isEmpty());
    EXPECT_STREQ(sel.toString().c_str(), "");
}

TEST(SelCommandTest, RejectedTextLeavesTheSelectionEmpty)
{
    SelCommand sel;
    EXPECT_FALSE(sel.compile("@@@invalid@@@"));
    EXPECT_TRUE(sel.isEmpty());
    EXPECT_FALSE(sel.getErrorMsg().isEmpty());

    // the constructor has no way to report it
    SelCommand ctor("@@@invalid@@@");
    EXPECT_TRUE(ctor.isEmpty());
    EXPECT_STREQ(ctor.toString().c_str(), "");
}

// A copy owns its own node tree: it keeps selecting the same atoms after
// the source is compiled to something else.
TEST(SelCommandTest, CopySelectsTheSameAndIsIndependent)
{
    MolCoordPtr pMol = makeMol();
    SelCommand src("name CA");
    SelCommand copy(src);
    EXPECT_STREQ(copy.toString().c_str(), "name CA");

    ASSERT_TRUE(src.compile("chain B"));
    EXPECT_STREQ(copy.toString().c_str(), "name CA");
    EXPECT_EQ(selected(pMol, copy), "A1.CA A2.CA:A A2.CA:B");

    SelCommand empty;
    SelCommand copyOfEmpty(empty);
    EXPECT_TRUE(copyOfEmpty.isEmpty());
}

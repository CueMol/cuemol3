// -*-Mode: C++;-*-
//
// The grammar of the selection language: which expressions compile, and
// the canonical text a compiled selection is written back as (dumpNodes(),
// which toString() returns when no original text is kept). One row per
// rule; an expression that does not compile is listed with the kind of
// error it reports.
//
// What a selection selects is tested elsewhere (test_selcommand.cpp,
// test_sel_around_eval.cpp); the rewriting of test_sel_simplify.cpp is a
// different text form.
//

#include <gtest/gtest.h>
#include <common.h>
#include "molstr/SelCommand.hpp"

using molstr::SelCommand;
using molstr::SelectionPtr;
using qlib::LString;

namespace {

struct Accepted
{
    const char *expr;
    const char *dump;
};

struct Rejected
{
    const char *expr;
    const char *error;  // a part of the error message
};

const char *const kSyntax = "syntax error";
// A word that is no keyword is taken as the name of a stored selection.
const char *const kUndefined = "undefined reference";

const Accepted kAccepted[] = {
    // --- everything and nothing ---
    {"all", "*"},
    {"  *  ", "*"},
    {"none", "none"},

    // --- name lists: the rule shared by name / chain / resn / elem / alt ---
    // a list is written back in reverse order, without spaces
    {"name CA,N,O", "name O,N,CA"},
    {"name CA, N", "name N,CA"},
    // primes and asterisks (nucleic acid names), a leading digit, a number,
    // the word null, and a range of names
    {"name C1'", "name C1'"},
    {"name C4'*", "name C4'*"},
    {"name 1CA", "name 1CA"},
    {"name 123", "name 123"},
    {"name null", "name null"},
    {"name ABC : DEF", "name ABC:DEF"},
    // quoting, for what a bare name cannot hold; a regular expression
    {"name \"C.A\"", "name \"C.A\""},
    {"name 'N-1'", "name 'N-1'"},
    {"name /^C[AB]$/", "name /^C[AB]$/"},
    {"name CA,\"C.B\",/^N/", "name /^N/,\"C.B\",CA"},

    // --- the other keywords and the short forms ---
    {"n;CA", "name CA"},
    {"c; A,B", "chain B,A"},
    {"r;ALA", "resn ALA"},
    {"e; C", "elem C"},
    {"alt A,null", "alt null,A"},
    {"i;123A", "resi 123A"},
    {"resid 123:456", "resi 123:456"},

    // --- number lists and ranges ---
    // consecutive atom IDs are merged into a range; an insertion code after
    // an atom ID is dropped
    {"aid 1,2,3,4,5", "aid 1:5"},
    {"aid -10:-5", "aid -10:-5"},
    {"aid 123A:456B", "aid 123:456"},
    // residue numbers are not merged, but insertion codes of one number are
    {"resi 1,2,3,4,5", "resi 1,2,3,4,5"},
    {"resi 10A,10B,10C", "resi 10A:10C"},
    {"resi 10,10A,11", "resi 10,10A,11"},
    {"resi 123A,456:789,800B", "resi 123A,456:789,800B"},

    // --- comparisons of B factor and occupancy ---
    {"bfac<1.0e2 | occ<0.5", "(bfac < 100.0) or (occ < 0.5)"},
    {"not occ>50", "!(occ > 50.0)"},

    // --- residue properties ---
    {"rprop secondary = helix", "rprop secondary=helix"},
    {"rprop propname = \"value name\"", "rprop propname=\"value name\""},
    {"rprop secondary=/^hel/", "rprop secondary=\"^hel\""},
    {"rprop count=1.23", "rprop count=\"1.230000\""},

    // --- chain.residue.atom ---
    {"A.1:10.CA", "A.1:10.CA"},
    {"A,B.1,5,10:20.CA,CB,N", "B,A.1,5,10:20.N,CB,CA"},
    {"*.*.CA", "*.*.CA"},
    {"A.10A,10B.CA", "A.10A:10B.CA"},
    {"\"Chain A\".1.CA", "\"Chain A\".1.CA"},
    {"A . 1 . CA", "A.1.CA"},
    {"A.1./CA|N/", "A.1./CA|N/"},

    // --- distance ---
    {"name CA around 3", "(name CA) around 3.0"},
    {"name CA a;3.5", "(name CA) around 3.5"},
    {"name CA around 2.5e-1", "(name CA) around 0.25"},
    {"name CA around 3 [ mol1 ]", "(name CA) around 3.0 [\"mol1\"]"},
    {"name CA around 3.5 ['my pdb']", "(name CA) around 3.5 [\"my pdb\"]"},

    // --- precedence: not > and > or; "around" binds what stands before it;
    // "byres" takes all that follows ---
    {"name CA or name N and name O", "(name CA) or ((name N) and (name O))"},
    {"not name CA and name N", "(!(name CA)) and (name N)"},
    {"name CA and name N and name O", "((name CA) and (name N)) and (name O)"},
    {"(((name CA)))", "name CA"},
    {"name CA around 3 & chain A", "((name CA) around 3.0) and (chain A)"},
    {"chain A & name CA around 3", "((chain A) and (name CA)) around 3.0"},
    {"byres name CA around 3", "byres ((name CA) around 3.0)"},
    {"all and not chain A or none", "((*) and (!(chain A))) or (none)"},
};

const Rejected kRejected[] = {
    // --- name lists ---
    {"name", kSyntax},
    {"name CA,", kSyntax},
    {"name \"CA", kSyntax},
    {"name /^CA", kSyntax},
    // a digit followed by one letter reads as a residue number with an
    // insertion code, a number with a dot as a real, and . - are operators
    {"name 1A", kSyntax},
    {"name 1.5", kSyntax},
    {"name C.A", kSyntax},
    {"name -CA", kSyntax},
    {"*x", kSyntax},

    // --- numbers ---
    {"aid 123AB", kSyntax},
    {"resi 123::456", kSyntax},
    {"bfac>=50", kSyntax},
    // an exponent needs a decimal point before it: 1.0e2, not 1e2
    {"bfac>1e2", kSyntax},
    {"bfac>'50'", kSyntax},

    // --- residue properties ---
    {"rprop secondary", kSyntax},
    {"rprop prop.name=value", kSyntax},

    // --- chain.residue.atom ---
    {"A.1", kSyntax},
    {"A.1.5.CA", kSyntax},
    {"A.1:10:20.CA", kSyntax},

    // --- distance ---
    {"name CA around", kSyntax},
    {"around 3", kSyntax},
    {"name CA around 1e1", kSyntax},
    {"name CA around 3 []", kSyntax},
    {"name CA around 3 [mol pdb]", kSyntax},
    // only "around" takes another molecule
    {"name CA expand 3 [mol1]", kSyntax},

    // --- logic ---
    {"name CA and", kSyntax},
    {"(name CA", kSyntax},
    {"()", kSyntax},
    {"name CA not name N", kSyntax},

    // --- keywords are lower case; any other word names a stored selection ---
    {"ALL", kUndefined},
    {"allx", kUndefined},
    {"NAME CA", kUndefined},
    {"N; CA", kUndefined},
    {"Chain A", kUndefined},
    {"RESI 123", kUndefined},
    // ... but an operator in another case is a syntax error
    {"name CA AROUND 3", kSyntax},
};

}  // namespace

TEST(SelGrammar, AcceptedExpressionsAndTheirCanonicalText)
{
    for (const Accepted &row : kAccepted) {
        SelCommand *pCom = MB_NEW SelCommand();
        SelectionPtr pSel(pCom);
        ASSERT_TRUE(pCom->compile(row.expr, 0)) << row.expr;
        EXPECT_STREQ(pCom->dumpNodes().c_str(), row.dump) << row.expr;
        EXPECT_TRUE(pCom->getErrorMsg().isEmpty()) << row.expr;
    }
}

TEST(SelGrammar, RejectedExpressionsAndTheirErrors)
{
    for (const Rejected &row : kRejected) {
        SelCommand *pCom = MB_NEW SelCommand();
        SelectionPtr pSel(pCom);
        EXPECT_FALSE(pCom->compile(row.expr, 0)) << row.expr;
        EXPECT_NE(pCom->getErrorMsg().indexOf(row.error), -1)
            << row.expr << " -> " << pCom->getErrorMsg().c_str();
        EXPECT_STREQ(pCom->dumpNodes().c_str(), "(null)") << row.expr;
    }
}

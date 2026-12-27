#include <gtest/gtest.h>
#include <common.h>
#include <string>
#include "molstr/MolChain.hpp"
#include "molstr/MolResidue.hpp"

using molstr::MolChain;
using molstr::MolResidue;
using molstr::MolResiduePtr;
using molstr::ResidIndex;
using qlib::LString;

namespace {

MolResiduePtr addResidue(MolChain &chain, const ResidIndex &ind)
{
    MolResiduePtr pRes(new MolResidue());
    pRes->setIndex(ind);
    EXPECT_TRUE(chain.appendResidue(pRes)) << ind.toString().c_str();
    return pRes;
}

/// The residue indices in the order they were appended (begin() / end()).
std::string appendOrder(const MolChain &chain)
{
    std::string out;
    for (auto it = chain.begin(); it != chain.end(); ++it) {
        if (!out.empty())
            out += " ";
        out += (*it)->getIndex().toString().c_str();
    }
    return out;
}

/// The residue indices in index order (begin2() / end2()).
std::string indexOrder(const MolChain &chain)
{
    std::string out;
    for (auto it = chain.begin2(); it != chain.end2(); ++it) {
        if (!out.empty())
            out += " ";
        out += it->first.toString().c_str();
        EXPECT_EQ(it->second->getIndex(), it->first);
    }
    return out;
}

}  // namespace

// A chain lists its residues in two orders: as they were appended (the
// order of the file, which the chain trace follows) and by residue index,
// where a residue with an insertion code comes after the plain number.
TEST(MolChainTest, ResiduesAreListedInAppendOrderAndInIndexOrder)
{
    MolChain chain;
    addResidue(chain, ResidIndex(3));
    addResidue(chain, ResidIndex(2, 'A'));
    addResidue(chain, ResidIndex(1));
    addResidue(chain, ResidIndex(2));

    EXPECT_EQ(chain.getSize(), 4);
    EXPECT_EQ(appendOrder(chain), "3 2A 1 2");
    EXPECT_EQ(indexOrder(chain), "1 2 2A 3");
}

TEST(MolChainTest, AppendDuplicateIndexReturnsFalse)
{
    MolChain chain;
    MolResiduePtr pRes1 = addResidue(chain, ResidIndex(1));

    MolResiduePtr pRes2(new MolResidue());
    pRes2->setIndex(ResidIndex(1));
    EXPECT_FALSE(chain.appendResidue(pRes2));
    EXPECT_EQ(chain.getSize(), 1);
    // the residue that was there first stays
    EXPECT_EQ(chain.getResidue(ResidIndex(1)).get(), pRes1.get());
    EXPECT_EQ(appendOrder(chain), "1");
}

TEST(MolChainTest, AppendResidueSetsChainName)
{
    MolChain chain;
    chain.setName("B");
    MolResiduePtr pRes = addResidue(chain, ResidIndex(1));
    EXPECT_EQ(pRes->getChainName(), LString("B"));
}

// The insertion code is part of the index: 5 and 5A are different
// residues, by a ResidIndex or by its text form.
TEST(MolChainTest, GetResidueMatchesNumberAndInsertionCode)
{
    MolChain chain;
    MolResiduePtr p10 = addResidue(chain, ResidIndex(10));
    MolResiduePtr p5A = addResidue(chain, ResidIndex(5, 'A'));

    EXPECT_EQ(chain.getResidue(ResidIndex(10)).get(), p10.get());
    EXPECT_EQ(chain.getResidue(ResidIndex(5, 'A')).get(), p5A.get());
    EXPECT_EQ(chain.getResidue("10").get(), p10.get());
    EXPECT_EQ(chain.getResidue("5A").get(), p5A.get());

    EXPECT_TRUE(chain.getResidue(ResidIndex(5)).isnull());
    EXPECT_TRUE(chain.getResidue(ResidIndex(10, 'A')).isnull());
    EXPECT_TRUE(chain.getResidue(ResidIndex(99)).isnull());
}

// Removing a residue, by pointer or by index, takes it out of both orders
// and leaves the others where they were.
TEST(MolChainTest, RemoveResidueTakesItOutOfBothOrders)
{
    MolChain chain;
    MolResiduePtr p3 = addResidue(chain, ResidIndex(3));
    MolResiduePtr p1 = addResidue(chain, ResidIndex(1));
    MolResiduePtr p4 = addResidue(chain, ResidIndex(4));
    MolResiduePtr p2 = addResidue(chain, ResidIndex(2));

    EXPECT_TRUE(chain.removeResidue(p1));
    EXPECT_TRUE(chain.removeResidue(ResidIndex(4)));
    EXPECT_EQ(chain.getSize(), 2);
    EXPECT_EQ(appendOrder(chain), "3 2");
    EXPECT_EQ(indexOrder(chain), "2 3");
    EXPECT_TRUE(chain.getResidue(ResidIndex(1)).isnull());
    EXPECT_EQ(chain.getResidue(ResidIndex(2)).get(), p2.get());
}

// A residue the chain does not hold is not removed, even when a residue of
// the same index is in the chain.
TEST(MolChainTest, RemoveResidueRejectsAResidueOfAnotherChain)
{
    MolChain chain;
    MolResiduePtr p1 = addResidue(chain, ResidIndex(1));

    MolResiduePtr pSameIndex(new MolResidue());
    pSameIndex->setIndex(ResidIndex(1));
    MolResiduePtr pOtherIndex(new MolResidue());
    pOtherIndex->setIndex(ResidIndex(2));

    EXPECT_FALSE(chain.removeResidue(pSameIndex));
    EXPECT_FALSE(chain.removeResidue(pOtherIndex));
    EXPECT_EQ(chain.getResidue(ResidIndex(1)).get(), p1.get());
    EXPECT_EQ(appendOrder(chain), "1");
    EXPECT_EQ(indexOrder(chain), "1");
}

// Removing an index the chain does not hold changes nothing and says so.
TEST(MolChainTest, RemoveResidueOfAnUnknownIndexReturnsFalse)
{
    MolChain chain;
    MolResiduePtr pRes(MB_NEW MolResidue());
    pRes->setIndex(ResidIndex(1));
    ASSERT_TRUE(chain.appendResidue(pRes));

    EXPECT_FALSE(chain.removeResidue(ResidIndex(99)));
    EXPECT_EQ(chain.getSize(), 1);
}

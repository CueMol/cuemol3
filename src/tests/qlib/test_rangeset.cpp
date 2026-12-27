#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LScrRangeSet.hpp"

using qlib::LScrRangeSet;
using qlib::LString;

// Helper: build a RangeSet from half-open integer ranges [start, end)
static LScrRangeSet makeRange(std::initializer_list<std::pair<int,int>> ranges)
{
    LScrRangeSet rs;
    for (auto &p : ranges)
        rs = rs.scr_appendInt(p.first, p.second);
    return rs;
}

// Ranges are kept sorted, and a range that overlaps or touches another is
// merged with it. The scr_* methods return the result and leave the
// receiver alone.
TEST(LScrRangeSet, AppendSortsAndMergesOverlappingAndAdjacentRanges)
{
    LScrRangeSet rs;
    LScrRangeSet rs2 = rs.scr_appendInt(5, 10);
    EXPECT_TRUE(rs.isEmpty());
    EXPECT_TRUE(rs2.toString().equals("5:9"));

    EXPECT_TRUE(makeRange({{20, 30}, {-10, -5}, {100, 110}}).toString().equals("-10:-6,20:29,100:109"));
    EXPECT_TRUE(makeRange({{1, 10}, {5, 15}}).toString().equals("1:14"));
    EXPECT_TRUE(makeRange({{1, 10}, {10, 20}}).toString().equals("1:19"));
    // a range bridging two others joins all three
    EXPECT_TRUE(makeRange({{1, 10}, {20, 30}, {8, 22}}).toString().equals("1:29"));
}

// [5,6) holds one element and is written without a colon; [5,5) holds none.
TEST(LScrRangeSet, AppendSingleElementAndEmptyRange)
{
    EXPECT_TRUE(makeRange({{5, 6}}).toString().equals("5"));
    EXPECT_TRUE(makeRange({{5, 5}}).isEmpty());
    EXPECT_TRUE(makeRange({{5, 5}}).toString().equals(""));
}

TEST(LScrRangeSet, AppendRangeSet)
{
    LScrRangeSet rs1 = makeRange({{1, 10}, {30, 40}});
    LScrRangeSet rs2 = makeRange({{15, 25}, {35, 45}});
    LScrRangeSet result = rs1.scr_append(rs2);
    EXPECT_TRUE(result.toString().equals("1:9,15:24,30:44"));
    EXPECT_TRUE(rs1.toString().equals("1:9,30:39"));
}

// Removing from the middle splits a range, from an end trims it, and a
// removed range that spans several ranges drops the ones inside it. An empty
// range, and one that only touches its neighbours, remove nothing.
TEST(LScrRangeSet, RemoveIntSplitsTrimsAndDrops)
{
    LScrRangeSet rs = makeRange({{1, 10}});
    EXPECT_TRUE(rs.scr_removeInt(4, 7).toString().equals("1:3,7:9"));
    EXPECT_TRUE(rs.toString().equals("1:9"));

    EXPECT_TRUE(rs.scr_removeInt(1, 5).toString().equals("5:9"));
    EXPECT_TRUE(rs.scr_removeInt(5, 10).toString().equals("1:4"));
    EXPECT_TRUE(rs.scr_removeInt(20, 30).toString().equals("1:9"));

    LScrRangeSet three = makeRange({{1, 10}, {20, 30}, {40, 50}});
    EXPECT_TRUE(three.scr_removeInt(5, 45).toString().equals("1:4,45:49"));
    EXPECT_TRUE(three.scr_removeInt(5, 5).toString().equals("1:9,20:29,40:49"));
    EXPECT_TRUE(three.scr_removeInt(10, 20).toString().equals("1:9,20:29,40:49"));
}

TEST(LScrRangeSet, RemoveRangeSet)
{
    LScrRangeSet rs1 = makeRange({{1, 100}});
    LScrRangeSet rs2 = makeRange({{10, 20}, {30, 40}, {50, 60}});
    LScrRangeSet result = rs1.scr_remove(rs2);
    EXPECT_TRUE(result.toString().equals("1:9,20:29,40:49,60:99"));
}

// contains() is true only when one range holds the whole of [start, end).
TEST(LScrRangeSet, ContainsInt)
{
    LScrRangeSet rs = makeRange({{1, 10}, {20, 30}, {40, 50}});
    EXPECT_TRUE(rs.contains(2, 5));
    EXPECT_TRUE(rs.contains(1, 10));
    EXPECT_TRUE(rs.contains(22, 28));
    EXPECT_FALSE(rs.contains(5, 15));
    EXPECT_FALSE(rs.contains(11, 19));
    // the end is exclusive
    EXPECT_TRUE(rs.contains(9, 10));
    EXPECT_FALSE(rs.contains(0, 1));
    EXPECT_FALSE(rs.contains(10, 11));
    // an empty range is held by the range it lies in, and by no gap
    EXPECT_TRUE(rs.contains(5, 5));
    EXPECT_FALSE(rs.contains(15, 15));
}

// The complement runs from the smallest to the largest int, and negating it
// gives the original back; so it does for the empty set and the full range.
TEST(LScrRangeSet, Negate)
{
    LScrRangeSet original = makeRange({{10, 20}, {30, 40}});
    LScrRangeSet neg = original.negate();
    EXPECT_STREQ(neg.toString().c_str(), "-2147483648:9,20:29,40:2147483646");
    EXPECT_STREQ(neg.negate().toString().c_str(), "10:19,30:39");

    const LScrRangeSet full = LScrRangeSet().negate();
    EXPECT_STREQ(full.toString().c_str(), "-2147483648:2147483646");
    EXPECT_TRUE(full.negate().isEmpty());
}

// The text form: inclusive "start:end" elements joined by commas, a single
// number for one element.
TEST(LScrRangeSet, ToStringFromString)
{
    LScrRangeSet original = makeRange({{-10, -5}, {1, 11}, {15, 16}, {100, 201}});
    LString s = original.toString();
    EXPECT_STREQ(s.c_str(), "-10:-6,1:10,15,100:200");

    LScrRangeSet parsed;
    EXPECT_TRUE(parsed.fromString(s));
    EXPECT_TRUE(parsed.contains(15, 16));
    EXPECT_FALSE(parsed.contains(15, 17));
    EXPECT_TRUE(parsed.contains(100, 201));
    EXPECT_TRUE(parsed.toString().equals(s));

    EXPECT_FALSE(parsed.fromString("1:x"));
}

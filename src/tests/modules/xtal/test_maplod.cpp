// -*-Mode: C++;-*-
//
// Tests for the level-of-detail helpers of the map renderers: the
// budget-derived stride and the stride-aligned node range.
//

#include <gtest/gtest.h>
#include <common.h>
#include "xtal/MapLod.hpp"

using xtal::lodCellCount;
using xtal::lodStepForBudget;
using xtal::lodAlignRange;
using xtal::LodRange;

TEST(MapLod, CellCount)
{
    EXPECT_EQ(lodCellCount(12, 12, 12, 1), 11LL * 11 * 11);
    EXPECT_EQ(lodCellCount(12, 12, 12, 2), 5LL * 5 * 5);
    EXPECT_EQ(lodCellCount(13, 13, 13, 2), 6LL * 6 * 6);
    EXPECT_EQ(lodCellCount(1, 12, 12, 1), 0);
    EXPECT_EQ(lodCellCount(0, 12, 12, 1), 0);
}

// The stride is an isotropic power of two, the smallest one under the
// budget, so typical cryo-EM box sizes at the 16 Mcell default give:
// 256^3 -> 1, 300^3 / 512^3 -> 2, 1024^3 -> 4, and a small map -> 1.
TEST(MapLod, StepForBudget)
{
    const long long budget = 16LL << 20;
    EXPECT_EQ(lodStepForBudget(12, 12, 12, budget), 1);
    EXPECT_EQ(lodStepForBudget(256, 256, 256, budget), 1);
    EXPECT_EQ(lodStepForBudget(300, 300, 300, budget), 2);
    EXPECT_EQ(lodStepForBudget(512, 512, 512, budget), 2);
    EXPECT_EQ(lodStepForBudget(1024, 1024, 1024, budget), 4);
    EXPECT_EQ(lodStepForBudget(2048, 2048, 2048, budget), 8);
    // anisotropic region: only the product matters
    EXPECT_EQ(lodStepForBudget(1024, 256, 256, budget), 2);
    // the stride is capped at 64 even when the budget is still exceeded
    EXPECT_EQ(lodStepForBudget(100000, 100000, 100000, 1), 64);
}

// The node range [lo, hi] of a block (start st, n nodes) is clamped to the
// block and widened to the stride grid, which is aligned to the block start
// and not to absolute index 0. The span is a whole number of cubes: an
// incomplete tail cube is dropped. A disjoint range or an empty block gives
// span 0.
TEST(MapLod, AlignRange)
{
    struct Row {
        int lo, hi, st, n, step;
        int start, span;  // start < 0: only the (empty) span is specified
        const char *what;
    };
    const Row rows[] = {
        {0, 11, 0, 12, 1, 0, 11, "whole block: n-1 cells"},
        {0, 11, 0, 12, 2, 0, 10, "last aligned node is 10: tail cube [10,12] dropped"},
        {0, 12, 0, 13, 2, 0, 12, "last aligned node is 12: tail cube kept"},
        {3, 14, 3, 12, 4, 3, 8, "block 3..14: aligned nodes 3,7,11"},
        {6, 9, 3, 12, 4, 3, 8, "rounds down to 3 and up to 11"},
        {8, 9, 3, 12, 4, 7, 4, "rounds down to 7 and up to 11"},
        {-20, 5, 0, 12, 2, 0, 6, "clamped on the low side"},
        {6, 100, 0, 12, 2, 6, 4, "stops at the last aligned node"},
        {20, 30, 0, 12, 1, -1, 0, "disjoint range"},
        {0, 5, 0, 0, 1, -1, 0, "empty block"},
    };
    for (const Row &r : rows) {
        const LodRange got = lodAlignRange(r.lo, r.hi, r.st, r.n, r.step);
        if (r.start >= 0) EXPECT_EQ(got.start, r.start) << r.what;
        EXPECT_EQ(got.span, r.span) << r.what;
    }
}

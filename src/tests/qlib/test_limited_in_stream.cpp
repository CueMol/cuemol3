#include <gtest/gtest.h>
#include <common.h>

#include <qlib/LimitedInStream.hpp>
#include <qlib/LineStream.hpp>
#include <qlib/StringStream.hpp>

#include <string>

using qlib::LimitedInStream;
using qlib::StrInStream;

namespace {

// Read the stream byte-by-byte until EOF (-1). Returns the bytes read
// as a std::string so that test bodies can compare contents directly.
std::string drainByByte(qlib::InStream &ins)
{
    std::string out;
    while (true) {
        int c = ins.read();
        if (c < 0) break;
        out.push_back(static_cast<char>(c));
    }
    return out;
}

}  // namespace

// isLimitHit() is what a content sniffer uses to tell "the reader stopped
// because the cap cut it off" apart from "the reader stopped because the
// source ended"; limit() and consumed() are the budget and what is spent.

// The source ends inside the budget: the whole payload comes through, by
// byte and by block, and running dry is not a limit hit.
TEST(LimitedInStream, SourceEndingInsideTheBudgetIsNotAHit)
{
    {
        StrInStream src("abcdef");
        LimitedInStream lim(src, 100);
        EXPECT_EQ(lim.limit(), 100);
        EXPECT_EQ(lim.consumed(), 0);
        EXPECT_EQ(lim.read(), 'a');
        EXPECT_EQ(lim.read(), 'b');
        EXPECT_EQ(lim.consumed(), 2);
        EXPECT_EQ(drainByByte(lim), "cdef");
        EXPECT_FALSE(lim.ready());
        EXPECT_EQ(lim.read(), -1);
        EXPECT_FALSE(lim.isLimitHit());
        EXPECT_EQ(lim.consumed(), 6);
    }
    {
        // the block request is passed through whole and the source returns less
        StrInStream src("abcdef");
        LimitedInStream lim(src, 100);
        char buf[16] = {0};
        EXPECT_EQ(lim.read(buf, 0, 16), 6);
        EXPECT_EQ(std::string(buf, 6), "abcdef");
        EXPECT_LE(lim.read(buf, 0, 16), 0);
        EXPECT_FALSE(lim.ready());
        EXPECT_FALSE(lim.isLimitHit());
        EXPECT_EQ(lim.consumed(), 6);
    }
}

// Cap smaller than the source: only the first N bytes are delivered and any
// further read returns -1 although the source still has bytes. The budget
// running out is a hit, and stays one.
TEST(LimitedInStream, ByteReadsStopAtTheCapAndReportAHit)
{
    StrInStream src("abcdefghij");
    LimitedInStream lim(src, 4);
    EXPECT_FALSE(lim.isLimitHit());
    EXPECT_EQ(drainByByte(lim), "abcd");
    EXPECT_FALSE(lim.ready());
    EXPECT_TRUE(lim.isLimitHit());
    EXPECT_EQ(lim.read(), -1);
    EXPECT_TRUE(lim.isLimitHit());
    EXPECT_EQ(lim.consumed(), 4);
}

// Draining exactly the budget counts as a hit even though the source
// ended at the same byte: the limiter cannot know whether more data
// would have followed, so callers see one (harmless) extra retry.
TEST(LimitedInStream, CapEqualsSourceCountsAsHit)
{
    StrInStream src("abcdef");
    LimitedInStream lim(src, 6);
    EXPECT_EQ(drainByByte(lim), "abcdef");
    EXPECT_FALSE(lim.ready());
    EXPECT_EQ(lim.read(), -1);
    EXPECT_EQ(lim.consumed(), 6);
    EXPECT_TRUE(lim.isLimitHit());
}

// A block read whose request exceeds the remaining budget is shortened to
// what is left under the cap; that shortening is what marks the limit as
// hit. A later read gives no more data.
TEST(LimitedInStream, BlockReadIsClampedToTheCapAndSetsHit)
{
    StrInStream src("0123456789ABCDEF");
    LimitedInStream lim(src, 5);

    char buf[16] = {0};
    EXPECT_FALSE(lim.isLimitHit());
    EXPECT_EQ(lim.read(buf, 0, 16), 5);
    EXPECT_EQ(std::string(buf, 5), "01234");
    EXPECT_TRUE(lim.isLimitHit());
    EXPECT_EQ(lim.consumed(), 5);

    char buf2[8] = {0};
    EXPECT_LE(lim.read(buf2, 0, 8), 0);  // EOF: implementations may return 0 or -1.
    EXPECT_FALSE(lim.ready());
}

// A cap of zero delivers nothing and is a hit from the start.
TEST(LimitedInStream, CapZeroIsHitImmediately)
{
    StrInStream src("hello");
    LimitedInStream lim(src, 0);
    EXPECT_FALSE(lim.ready());
    EXPECT_TRUE(lim.isLimitHit());
    EXPECT_EQ(lim.read(), -1);
    EXPECT_EQ(lim.consumed(), 0);
}

TEST(LimitedInStream, SkipCountsTowardBudget)
{
    StrInStream src("0123456789ABCDEF");
    LimitedInStream lim(src, 5);
    EXPECT_EQ(lim.skip(3), 3);
    EXPECT_EQ(lim.consumed(), 3);
    EXPECT_FALSE(lim.isLimitHit());
    // Request beyond the remaining budget is shortened to 2 -> hit.
    EXPECT_EQ(lim.skip(10), 2);
    EXPECT_EQ(lim.consumed(), 5);
    EXPECT_TRUE(lim.isLimitHit());
}

// The pattern every text sniffer uses: LineStream over the capped
// stream, `while (lin.ready()) lin.readLine();`. When the loop exits
// because the cap ran out, isLimitHit() is true ...
TEST(LimitedInStream, LineStreamLoopOverCapReportsHit)
{
    std::string text;
    for (int i = 0; i < 200; ++i) text += "line padding padding padding padding padding padding padding\n";
    ASSERT_GT(text.size(), 3000u);
    StrInStream src(text.data(), static_cast<int>(text.size()));
    LimitedInStream lim(src, 3000);
    qlib::LineStream lin(lim);
    int nlines = 0;
    while (lin.ready()) {
        lin.readLine();
        ++nlines;
    }
    EXPECT_GT(nlines, 0);
    EXPECT_TRUE(lim.isLimitHit());
    EXPECT_EQ(lim.consumed(), 3000);
}

// ... and when it exits because the source reached EOF with budget to
// spare, isLimitHit() is false.
TEST(LimitedInStream, LineStreamLoopOverEofDoesNotReportHit)
{
    std::string text;
    for (int i = 0; i < 10; ++i) text += "short line\n";
    StrInStream src(text.data(), static_cast<int>(text.size()));
    LimitedInStream lim(src, 3000);
    qlib::LineStream lin(lim);
    int nlines = 0;
    while (lin.ready()) {
        lin.readLine();
        ++nlines;
    }
    EXPECT_EQ(nlines, 10);
    EXPECT_FALSE(lim.isLimitHit());
    EXPECT_EQ(lim.consumed(), static_cast<qlib::qint64>(text.size()));
}

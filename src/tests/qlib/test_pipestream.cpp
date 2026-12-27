#include <gtest/gtest.h>
#include <common.h>
#include "qlib/PipeStream.hpp"

#include <memory>

using qlib::PipeStreamImpl;
using qlib::PipeInStream;
using qlib::PipeOutStream;

// The pipe is first in, first out. A block read gives what is there when it
// is less than asked for, and both read forms give -1 once the writer has
// closed and the data is gone.
TEST(PipeStreamImpl, BytesComeOutInTheOrderWrittenThenEOF)
{
    PipeStreamImpl impl;
    impl.write(42);
    impl.write("hello", 0, 5);
    impl.o_close();

    EXPECT_EQ(impl.read(), 42);

    char dst[10] = {};
    EXPECT_EQ(impl.read(dst, 0, 2), 2);
    EXPECT_EQ(std::string(dst, 2), "he");
    EXPECT_EQ(impl.read(dst, 0, 10), 3);
    EXPECT_EQ(std::string(dst, 3), "llo");

    EXPECT_EQ(impl.read(dst, 0, 4), -1);
    EXPECT_EQ(impl.read(), -1);
}

// ready() is false only when no byte can come any more: an open pipe is
// ready even while empty (a read would wait for the writer).
TEST(PipeStreamImpl, ReadyUntilClosedAndDrained)
{
    PipeStreamImpl impl;
    EXPECT_TRUE(impl.ready());
    impl.write(99);
    EXPECT_TRUE(impl.ready());
    impl.o_close();
    EXPECT_TRUE(impl.ready());
    EXPECT_EQ(impl.read(), 99);
    EXPECT_FALSE(impl.ready());
}

// skip() drops bytes from the front and returns how many it dropped.
TEST(PipeStreamImpl, SkipDropsFromTheFrontAndReturnsTheCount)
{
    PipeStreamImpl impl;
    impl.write("hello", 0, 5);
    impl.o_close();

    EXPECT_EQ(impl.skip(3), 3);
    EXPECT_EQ(impl.read(), 'l');
    // fewer bytes left than asked for
    EXPECT_EQ(impl.skip(10), 1);
    EXPECT_EQ(impl.read(), -1);
}

// A PipeOutStream and a PipeInStream set on the same impl are the two ends
// of one pipe.
TEST(PipeStream, InStreamReadsWhatOutStreamWrote)
{
    auto pimpl = qlib::sp<PipeStreamImpl>(new PipeStreamImpl());

    PipeOutStream out;
    out.setImpl(pimpl);
    PipeInStream in;
    in.setImpl(pimpl);

    EXPECT_EQ(out.write("world", 0, 5), 5);
    out.write('!');
    out.close();

    char dst[8] = {};
    EXPECT_EQ(in.read(dst, 0, 5), 5);
    EXPECT_EQ(std::string(dst, 5), "world");
    EXPECT_TRUE(in.ready());
    EXPECT_EQ(in.read(), '!');
    EXPECT_FALSE(in.ready());
    EXPECT_EQ(in.read(), -1);
}

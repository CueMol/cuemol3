#include <gtest/gtest.h>
#include <common.h>
#include "qlib/BinStream.hpp"
#include "qlib/PipeStream.hpp"

using qlib::BinInStream;
using qlib::BinOutStream;
using qlib::PipeInStream;
using qlib::PipeOutStream;
using qlib::PipeStreamImpl;

// Helper: create a linked pair of BinOutStream / BinInStream backed by a
// shared PipeStreamImpl so that whatever is written can be read back.
struct BinPipe {
    qlib::sp<PipeStreamImpl> impl;
    PipeOutStream raw_out;
    PipeInStream  raw_in;
    BinOutStream  out;
    BinInStream   in;

    BinPipe()
        : impl(new PipeStreamImpl())
    {
        raw_out.setImpl(impl);
        raw_in.setImpl(impl);
        out = raw_out;   // BinOutStream::operator=(OutStream&) shares impl
        in  = raw_in;    // BinInStream  ::operator=(InStream& ) shares impl (inherited)
    }

    // Signal end-of-stream so readFully/readStr don't block.
    void close_write() { impl->o_close(); }
};

// Values of every width written one after another come back in order: each
// read consumes exactly the bytes its write produced.
TEST(BinStream, MixedSequenceRoundTrip)
{
    BinPipe p;
    p.out.writeInt8(-1);
    p.out.writeInt16(0x1234);
    p.out.writeInt32(0x12345678);
    p.out.writeFloat32(3.14f);
    p.out.writeStr("hello");
    p.out.writeStr("");
    p.out.writeInt32(-3);
    p.close_write();

    EXPECT_EQ(p.in.readInt8(), -1);
    EXPECT_EQ(p.in.readInt16(), 0x1234);
    EXPECT_EQ(p.in.readInt32(), 0x12345678);
    EXPECT_EQ(p.in.readFloat32(), 3.14f);
    EXPECT_EQ(p.in.readStr(), qlib::LString("hello"));
    EXPECT_EQ(p.in.readStr(), qlib::LString());
    EXPECT_EQ(p.in.readInt32(), -3);
}

// The byte layout: values are packed without padding in the byte order of
// the host, and a string is its int32 length followed by its characters
// without a terminator.
TEST(BinStream, WrittenBytesArePackedInHostByteOrder)
{
    BinPipe p;
    p.out.writeInt8(0x7f);
    p.out.writeInt16(0x0102);
    p.out.writeInt32(0x03040506);
    p.out.writeStr("hi");
    p.close_write();

    std::string expected;
    const qlib::qint16 v16 = 0x0102;
    const qlib::qint32 v32 = 0x03040506;
    const qlib::qint32 len = 2;
    expected.push_back(0x7f);
    expected.append(reinterpret_cast<const char *>(&v16), sizeof v16);
    expected.append(reinterpret_cast<const char *>(&v32), sizeof v32);
    expected.append(reinterpret_cast<const char *>(&len), sizeof len);
    expected.append("hi");
    ASSERT_EQ(expected.size(), 13u);

    char buf[32];
    int n = p.impl->read(buf, 0, sizeof buf);
    ASSERT_EQ(n, 13);
    EXPECT_EQ(std::string(buf, 13), expected);
}

TEST(BinStream, WriteFixedStrPadded)
{
    BinPipe p;
    p.out.writeFixedStr("hi", 4);  // 2 chars + 2 zero bytes
    p.close_write();

    char buf[8];
    int n = p.impl->read(buf, 0, sizeof buf);
    ASSERT_EQ(n, 4);
    EXPECT_EQ(std::string(buf, 4), std::string("hi\0\0", 4));
}

// A reader does not swap unless told to; in MODE_SWAP every value is read
// with its bytes reversed.
TEST(BinStream, SwapModeReversesTheBytesOfEachValue)
{
    BinPipe p;
    p.out.writeInt16(0x0102);
    p.out.writeInt16(0x0102);
    p.out.writeInt32(0x01020304);
    p.close_write();

    EXPECT_EQ(p.in.readInt16(), 0x0102);
    p.in.setSwapMode(BinInStream::MODE_SWAP);
    EXPECT_EQ(p.in.readInt16(), static_cast<qlib::qint16>(0x0201));
    EXPECT_EQ(p.in.readInt32(), static_cast<qlib::qint32>(0x04030201));
}

// assertValue() reads one value of the given type and compares it.
TEST(BinStream, AssertValueReadsAndCompares)
{
    BinPipe p;
    p.out.writeInt32(99);
    p.out.writeInt32(99);
    p.out.writeInt32(7);
    p.close_write();
    EXPECT_TRUE(p.in.assertValue<qlib::qint32>(99));
    EXPECT_FALSE(p.in.assertValue<qlib::qint32>(0));
    EXPECT_EQ(p.in.readInt32(), 7);
}

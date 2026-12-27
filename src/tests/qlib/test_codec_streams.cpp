// The encoding filter streams scene files are written through (base64,
// gzip, xz): what goes in comes out, for payload sizes around the base64
// group of 3 and past the filters' internal buffer, read back in blocks
// and byte by byte.
#include <gtest/gtest.h>
#include <common.h>
#include "qlib/Base64Stream.hpp"
#include "qlib/GzipStream.hpp"
#include "qlib/LExceptions.hpp"
#include "qlib/LString.hpp"
#include "qlib/StringStream.hpp"
#include "qlib/XzStream.hpp"

#include <string>

using qlib::LString;
using qlib::StrInStream;
using qlib::StrOutStream;

namespace {

/// Bytes of every value, including NUL, with no short period.
std::string payload(size_t n)
{
    std::string out(n, '\0');
    unsigned int x = 12345u;
    for (size_t i = 0; i < n; ++i) {
        x = x * 1103515245u + 12345u;
        out[i] = static_cast<char>((x >> 16) & 0xff);
    }
    return out;
}

template <class OutT>
LString encode(const std::string &data)
{
    StrOutStream sink;
    OutT enc(sink);
    if (!data.empty()) enc.write(data.data(), 0, static_cast<int>(data.size()));
    enc.close();
    return sink.getString();
}

template <class InT>
std::string decode(const LString &encoded, bool bytewise)
{
    StrInStream src(encoded.c_str(), encoded.length());
    InT dec(src);
    std::string out;
    if (bytewise) {
        for (;;) {
            int c = dec.read();
            if (c < 0) break;
            out += static_cast<char>(c);
        }
    }
    else {
        char buf[1000];
        for (;;) {
            int n = dec.read(buf, 0, static_cast<int>(sizeof(buf)));
            if (n <= 0) break;
            out.append(buf, static_cast<size_t>(n));
        }
    }
    return out;
}

template <class OutT, class InT>
void expectRoundTrip()
{
    // 0-3: every remainder of a base64 group; 5000: past a 4096-byte buffer
    for (size_t n : {size_t(0), size_t(1), size_t(2), size_t(3), size_t(5000)}) {
        const std::string data = payload(n);
        const LString encoded = encode<OutT>(data);
        EXPECT_EQ(decode<InT>(encoded, false), data) << "block read, " << n << " bytes";
        EXPECT_EQ(decode<InT>(encoded, true), data) << "byte read, " << n << " bytes";
    }
}

}  // namespace

TEST(CodecStreams, Base64RoundTrip)
{
    expectRoundTrip<qlib::Base64OutStream, qlib::Base64InStream>();
    // the encoding itself: the standard alphabet with padding, and the
    // line ended by a newline
    EXPECT_EQ(encode<qlib::Base64OutStream>("hello"), LString("aGVsbG8=\n"));
}

TEST(CodecStreams, GzipRoundTrip)
{
    expectRoundTrip<qlib::GzipOutStream, qlib::GzipInStream>();
}

#ifdef HAVE_LZMA_H
TEST(CodecStreams, XzRoundTrip)
{
    expectRoundTrip<qlib::XzOutStream, qlib::XzInStream>();
}
#endif

// A gzip stream cut in the middle ends the read (by an exception or a
// short result); it neither hangs nor yields the full payload.
TEST(CodecStreams, TruncatedGzipDoesNotYieldThePayload)
{
    const std::string data = payload(5000);
    const LString whole = encode<qlib::GzipOutStream>(data);
    const LString half = whole.substr(0, whole.length() / 2);

    std::string got;
    try {
        got = decode<qlib::GzipInStream>(half, false);
    }
    catch (const qlib::LException &) {
        got.clear();
    }
    EXPECT_LT(got.size(), data.size());
}

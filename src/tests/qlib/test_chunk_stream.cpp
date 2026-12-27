// The container a scene file is: the XML document, then any number of data
// chunks, each between a start and an end marker that carry its id. Written
// by LDom2OutStream and read by LObjInStream3, which looks for the markers in
// a buffer it refills, so a marker can lie across two fillings.
#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LDOM2Stream.hpp"
#include "qlib/LDOM2Tree.hpp"
#include "qlib/LDataSrcContainer.hpp"
#include "qlib/LExceptions.hpp"
#include "qlib/LObjStream3.hpp"
#include "qlib/StringStream.hpp"

#include <string>
#include <vector>

using qlib::LString;

namespace {

/// Reader buffer for these tests, a little longer than the longest marker
/// (43 bytes). The payload sizes below run over more than this many
/// consecutive values, which puts every marker at every offset in the buffer.
constexpr int BUFSIZE = 64;

const std::string END_OF_XML = "\n========== End of XML ==========\n";

std::string startMark(int id)
{
    return LString::format("\n==========START datachunk:%05d==========\n", id).c_str();
}

std::string endMark(int id)
{
    return LString::format("\n==========END datachunk:%05d==========\n", id).c_str();
}

/// A data source whose chunk is a plain run of bytes.
class BytesContainer : public qlib::LDataSrcContainer
{
public:
    std::string m_data;

    explicit BytesContainer(const std::string &data) : m_data(data) {}

    bool isDataSrcWritable() const override { return true; }

    void writeDataChunkTo(qlib::LDom2OutStream &oos) const override
    {
        qlib::OutStream &os = oos;
        if (!m_data.empty()) os.write(m_data.data(), 0, static_cast<int>(m_data.size()));
    }

    void updateSrcPath(const LString &) override {}
};

std::string writeDoc(const std::vector<std::string> &payloads)
{
    std::vector<BytesContainer> conts(payloads.begin(), payloads.end());
    qlib::StrOutStream sink;
    qlib::LDom2OutStream oos(sink);
    qlib::LDom2Tree tree("scene");
    for (BytesContainer &c : conts) oos.prepareDataChunk(&c);
    oos.write(&tree);

    const LString s = sink.getString();
    return std::string(s.c_str(), s.length());
}

struct Chunk
{
    std::string id;
    std::string data;
    /// what the block read after the last byte returned: 0 at the end marker,
    /// negative when the input ended without one
    int last;
};

/// Read the chunks the way SceneXMLReader does, blockSize bytes at a time,
/// up to the end of the input or a chunk without an end marker.
std::vector<Chunk> readDoc(const std::string &doc, int blockSize = 1000)
{
    qlib::StrInStream src(doc.data(), static_cast<int>(doc.size()));
    qlib::LObjInStream3 ois(src);
    ois.setBufSize(BUFSIZE);
    ois.start();
    qlib::LDom2Tree tree;
    ois.read(tree);

    std::vector<Chunk> out;
    std::vector<char> buf(blockSize);
    for (;;) {
        const LString id = ois.getNextDataChunkID();
        if (id.isEmpty()) break;
        qlib::InStream *pin = ois.getNextChunkStream();
        Chunk c{id.c_str(), "", 0};
        while ((c.last = pin->read(buf.data(), 0, blockSize)) > 0)
            c.data.append(buf.data(), c.last);
        out.push_back(c);
        if (c.last < 0) break;
        ois.closeChunkStream(pin);
    }
    return out;
}

/// Bytes of every value, including NUL and newline.
std::string binary(int n)
{
    std::string s;
    for (int i = 0; i < n; ++i) s += static_cast<char>((i * 37 + 10) & 0xff);
    return s;
}

}  // namespace

// Every chunk comes back byte for byte under the id it was given, in order,
// wherever its markers fall in the reader's buffer and whatever the size of
// the blocks it is read in. An empty chunk is a chunk.
TEST(ChunkStream, ChunksComeBackExactlyWhereverTheMarkersFall)
{
    for (int blockSize : {7, 1000}) {
        for (int size = 0; size <= 2 * BUFSIZE; ++size) {
            SCOPED_TRACE(::testing::Message() << "size " << size << ", block " << blockSize);
            const std::vector<std::string> payloads = {binary(size), "", binary(300)};
            const std::vector<Chunk> got = readDoc(writeDoc(payloads), blockSize);

            ASSERT_EQ(got.size(), payloads.size());
            for (size_t i = 0; i < got.size(); ++i) {
                EXPECT_EQ(got[i].id, LString::format("datachunk:%05d", int(i)).c_str());
                ASSERT_EQ(got[i].data, payloads[i]) << "chunk " << i;
            }
        }
    }
}

// Only the chunk's own complete end marker ends it: the beginning of that
// marker, and the markers of other chunks, are ordinary payload.
TEST(ChunkStream, PayloadThatLooksLikeAMarkerIsPayload)
{
    const std::string own = endMark(0);
    const std::string lookalikes[] = {
        own.substr(0, own.size() - 1) + "x",
        // directly followed by the real one (one byte more would complete the
        // marker with the first newline of the real one)
        own.substr(0, own.size() - 2),
        "\n\n==========\n==========END \n==========END datachunk:0000",
        endMark(1),
        startMark(1),
        END_OF_XML,
    };
    int row = 0;
    for (const std::string &text : lookalikes) {
        for (int pad = 0; pad < BUFSIZE; ++pad) {
            SCOPED_TRACE(::testing::Message() << "row " << row << ", padding " << pad);
            const std::string payload = std::string(pad, 'x') + text;
            const std::vector<Chunk> got = readDoc(writeDoc({payload, "next"}));
            ASSERT_EQ(got.size(), 2u);
            ASSERT_EQ(got[0].data, payload);
            ASSERT_EQ(got[1].data, "next");
        }
        ++row;
    }
}

// A file cut anywhere after the XML: chunks whose end marker is there are
// whole; the one that lost it gives what there is of its payload and then a
// negative read, not the 0 of a complete chunk; and a chunk whose start marker
// is not complete is not announced. Other text where a start marker is due is
// an error.
TEST(ChunkStream, InputWithoutAnEndMarkerIsToldFromACompleteChunk)
{
    const std::vector<std::string> payloads = {binary(90), "the second payload"};
    const std::string doc = writeDoc(payloads);
    const size_t xmlEnd = doc.find(END_OF_XML) + END_OF_XML.size();

    for (size_t cut = xmlEnd; cut < doc.size(); ++cut) {
        SCOPED_TRACE(::testing::Message() << "cut at " << cut << " of " << doc.size());
        const std::vector<Chunk> got = readDoc(doc.substr(0, cut));

        size_t announced = 0;
        for (int i = 0; i < 2; ++i) {
            const size_t begin = doc.find(startMark(i)) + startMark(i).size();
            const size_t end = begin + payloads[i].size();
            if (cut < begin) break;
            ++announced;
            ASSERT_GT(got.size(), size_t(i));
            if (cut >= end) {
                EXPECT_EQ(got[i].data, payloads[i]);
            }
            else {
                EXPECT_EQ(got[i].data, payloads[i].substr(0, got[i].data.size()));
            }
            if (cut >= end + endMark(i).size()) {
                EXPECT_EQ(got[i].last, 0);
            }
            else {
                EXPECT_LT(got[i].last, 0);
            }
        }
        EXPECT_EQ(got.size(), announced);
    }

    std::string garbled = doc;
    garbled.replace(doc.find(startMark(1)), 11, "\nnot marker");
    EXPECT_THROW(readDoc(garbled), qlib::FileFormatException);
}

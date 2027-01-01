#include <gtest/gtest.h>
#include <cstring>
#include <common.h>
#include "qsys/StreamManager.hpp"
#include "qsys/SceneXMLReader.hpp"
#include "qsys/SceneXMLWriter.hpp"
#include "qsys/InOutHandler.hpp"
#include "qsys/ObjReader.hpp"
#include "qsys/Object.hpp"
#include "qsys/SceneManager.hpp"
#include "qsys/Camera.hpp"
#include <qlib/LByteArray.hpp>
#include <qlib/LVarArray.hpp>
#include <string>

using qlib::LString;
using qsys::StreamManager;
using qsys::InOutHandler;

// -----------------------------------------------------------------------
// Helpers for async load tests
// -----------------------------------------------------------------------

namespace {

// Minimal Object subclass
class AsyncTestObject : public qsys::Object {
public:
    std::string m_data;
    qlib::LCloneableObject *clone() const override { return nullptr; }
};

// ObjReader that drains the stream and stores bytes in the attached object
class AsyncTestReader : public qsys::ObjReader {
public:
    bool read(qlib::InStream &ins) override {
        AsyncTestObject *pObj = getTarget<AsyncTestObject>();
        int c;
        while ((c = ins.read()) != -1) {
            pObj->m_data += static_cast<char>(c);
        }
        return true;
    }
    qsys::ObjectPtr createDefaultObj() const override {
        return qsys::ObjectPtr(new AsyncTestObject());
    }
    const char *getName() const override { return "test_async"; }
    const char *getTypeDescr() const override { return "Test async reader"; }
    const char *getFileExt() const override { return "*.tst"; }
};

// ObjReader whose read() always throws an exception
class ThrowingReader : public qsys::ObjReader {
public:
    bool read(qlib::InStream &) override {
        MB_THROW(qlib::FileFormatException, "intentional read failure");
        return false;
    }
    qsys::ObjectPtr createDefaultObj() const override {
        return qsys::ObjectPtr(new AsyncTestObject());
    }
    const char *getName() const override { return "throwing_reader"; }
    const char *getTypeDescr() const override { return "Throwing reader"; }
    const char *getFileExt() const override { return "*.err"; }
};

// Build a LByteArray smart-ptr containing the given bytes
qlib::LScrSp<qlib::LByteArray> makeBuf(const char *src, int len)
{
    auto *p = new qlib::LByteArray(len);
    std::memcpy(p->data(), src, len);
    return qlib::LScrSp<qlib::LByteArray>(p);
}

// -----------------------------------------------------------------------
// Minimal JSON parsing helpers for StreamManager JSON tests
// -----------------------------------------------------------------------

// Represents one entry from getInfoJSON2() output.
struct InfoJSON2Entry {
    std::string descr, fext, name;
    int category = -1;
};

// Extract a quoted-string field value from a flat JSON object fragment.
// e.g. extractJsonString(R"({"name": "qsc_xml"})", "name") -> "qsc_xml"
// Returns empty string if the key is not found.
static std::string extractJsonString(const std::string &obj, const std::string &key)
{
    const std::string needle = "\"" + key + "\"";
    auto pos = obj.find(needle);
    if (pos == std::string::npos) return {};
    pos = obj.find('"', pos + needle.size());
    if (pos == std::string::npos) return {};
    auto end = obj.find('"', pos + 1);
    if (end == std::string::npos) return {};
    return obj.substr(pos + 1, end - pos - 1);
}

// Extract an integer field value from a flat JSON object fragment.
// e.g. extractJsonInt(R"({"category": 3})", "category") -> 3
// Returns -1 if the key is not found or the value is not parseable as int.
static int extractJsonInt(const std::string &obj, const std::string &key)
{
    const std::string needle = "\"" + key + "\"";
    auto pos = obj.find(needle);
    if (pos == std::string::npos) return -1;
    pos = obj.find(':', pos + needle.size());
    if (pos == std::string::npos) return -1;
    ++pos;
    while (pos < obj.size() && obj[pos] == ' ') ++pos;
    try { return std::stoi(obj.substr(pos)); }
    catch (...) { return -1; }
}

// Parse the output of StreamManager::getInfoJSON2() into a vector of entries.
// Expected format: [{"descr":"...","fext":"...","name":"...","category":N},...]
// Each top-level {...} is one entry; nested braces are not expected in this output.
static std::vector<InfoJSON2Entry> parseInfoJSON2(const std::string &json)
{
    std::vector<InfoJSON2Entry> result;
    auto pos = json.find('[');
    if (pos == std::string::npos) return result;
    while (true) {
        auto beg = json.find('{', pos);
        if (beg == std::string::npos) break;
        auto end = json.find('}', beg);
        if (end == std::string::npos) break;
        const std::string obj = json.substr(beg, end - beg + 1);
        InfoJSON2Entry e;
        e.descr    = extractJsonString(obj, "descr");
        e.fext     = extractJsonString(obj, "fext");
        e.name     = extractJsonString(obj, "name");
        e.category = extractJsonInt(obj, "category");
        result.push_back(e);
        pos = end + 1;
    }
    return result;
}

}  // namespace

// StreamManager singleton is created by qsys::init() via QsysEnvironment (test_main.cpp).
// qsys::init("") registers all classes. SetUp() then registers:
//   SceneXMLReader  (nickname "qsc_xml", category IOH_CAT_SCEREADER=3)
//   SceneXMLWriter  (nickname "qsc_xml", category IOH_CAT_SCEWRITER=4)
// No ObjReader (catID=0) or ObjWriter (catID=1) handlers are registered.

// -----------------------------------------------------------------------
// createHandler / createHandlerPtr / createReaderPtr
// -----------------------------------------------------------------------

// A handler is looked up by its nickname AND its category: "qsc_xml" names
// both the scene reader and the scene writer, and is neither an object
// reader nor an object writer.
TEST(StreamManagerTest, HandlerIsCreatedByNicknameAndCategory)
{
    StreamManager *sm = StreamManager::getInstance();

    InOutHandler *pReader = sm->createHandlerPtr("qsc_xml", InOutHandler::IOH_CAT_SCEREADER);
    ASSERT_NE(pReader, nullptr);
    EXPECT_NE(dynamic_cast<qsys::SceneXMLReader *>(pReader), nullptr);
    delete pReader;

    InOutHandler *pWriter = sm->createHandlerPtr("qsc_xml", InOutHandler::IOH_CAT_SCEWRITER);
    ASSERT_NE(pWriter, nullptr);
    EXPECT_NE(dynamic_cast<qsys::SceneXMLWriter *>(pWriter), nullptr);
    delete pWriter;

    // the nickname matches but the category does not
    EXPECT_EQ(sm->createHandlerPtr("qsc_xml", InOutHandler::IOH_CAT_OBJREADER), nullptr);
    EXPECT_EQ(sm->createHandlerPtr("qsc_xml", InOutHandler::IOH_CAT_OBJWRITER), nullptr);
    EXPECT_EQ(sm->createReaderPtr("qsc_xml"), nullptr);

    // unknown nickname
    EXPECT_EQ(sm->createHandlerPtr("__unknown__", InOutHandler::IOH_CAT_OBJREADER), nullptr);
    EXPECT_EQ(sm->createReaderPtr("__unknown__"), nullptr);

    // the smart pointer form (what scripts call) answers the same way
    EXPECT_FALSE(sm->createHandler("qsc_xml", InOutHandler::IOH_CAT_SCEREADER).isnull());
    EXPECT_TRUE(sm->createHandler("__unknown__", InOutHandler::IOH_CAT_OBJREADER).isnull());
}

// -----------------------------------------------------------------------
// getInfoJSON2 -- structural and semantic validation
// -----------------------------------------------------------------------

// The output is a JSON array with one entry per registered handler (here the
// scene reader and the scene writer), each carrying a description, a file
// extension, the nickname and the category.
// Entry order is not guaranteed (m_rdrinfotab is sorted by ABI name key).
TEST(StreamManagerTest, GetInfoJSON2ListsEveryRegisteredHandler)
{
    const std::string json = StreamManager::getInstance()->getInfoJSON2().c_str();
    ASSERT_FALSE(json.empty());
    EXPECT_EQ(json.front(), '[');
    EXPECT_NE(json.find(']'), std::string::npos);

    const auto entries = parseInfoJSON2(json);
    ASSERT_EQ(static_cast<int>(entries.size()), 2);

    const InfoJSON2Entry *pReader = nullptr, *pWriter = nullptr;
    for (const auto &e : entries) {
        EXPECT_FALSE(e.descr.empty()) << "descr must be a non-empty string";
        EXPECT_FALSE(e.fext.empty())  << "fext must be a non-empty string";
        if (e.category == InOutHandler::IOH_CAT_SCEREADER) pReader = &e;
        if (e.category == InOutHandler::IOH_CAT_SCEWRITER) pWriter = &e;
    }
    ASSERT_NE(pReader, nullptr) << "no entry with category IOH_CAT_SCEREADER";
    ASSERT_NE(pWriter, nullptr) << "no entry with category IOH_CAT_SCEWRITER";
    EXPECT_EQ(pReader->name, "qsc_xml");
    EXPECT_EQ(pWriter->name, "qsc_xml");
}

// -----------------------------------------------------------------------
// getReaderInfoJSON / getWriterInfoJSON
// -----------------------------------------------------------------------

// These list the object readers / writers only. None is registered in this
// test environment, so both give the empty form of the pseudo-JS literal.
TEST(StreamManagerTest, ReaderAndWriterInfoJSONAreEmptyWithoutObjectHandlers)
{
    EXPECT_EQ(StreamManager::getInstance()->getReaderInfoJSON(), LString("({ size: 0 })\n"));
    EXPECT_EQ(StreamManager::getInstance()->getWriterInfoJSON(), LString("({ size: 0 })\n"));
}

// -----------------------------------------------------------------------
// unregistReader
// -----------------------------------------------------------------------

TEST(StreamManagerTest, UnregistReaderUnknownAbiNameReturnsFalse)
{
    StreamManager *sm = StreamManager::getInstance();
    EXPECT_FALSE(sm->unregistReader(LString("no::such::Reader")));
    // The writer flag does not change the lookup (one table, ABI-keyed).
    EXPECT_FALSE(sm->unregistReader(LString("no::such::Writer"), true));
}

// Unregistering a registered handler removes it from the table; the
// same ABI name can then be registered again (regIOHImpl throws on
// duplicates, so this also proves the entry is really gone).
TEST(StreamManagerTest, UnregistReaderRoundTrip)
{
    StreamManager *sm = StreamManager::getInstance();
    LString abiname(typeid(qsys::SceneXMLReader).name());
    ASSERT_TRUE(sm->isReaderRegistered(abiname));

    EXPECT_TRUE(sm->unregistReader(abiname));
    EXPECT_FALSE(sm->isReaderRegistered(abiname));
    EXPECT_FALSE(sm->unregistReader(abiname));

    // Restore for the rest of the suite.
    sm->registReader<qsys::SceneXMLReader>();
    EXPECT_TRUE(sm->isReaderRegistered(abiname));
}

// -----------------------------------------------------------------------
// Category and compression constants
// -----------------------------------------------------------------------

// Scripts read these numbers from the StreamManager and pass them back to
// createHandler / setCompressMode: the values are an ABI.
TEST(StreamManagerTest, CategoryAndCompressionValuesAreStable)
{
    auto *pSM = StreamManager::getInstance();

    EXPECT_EQ(pSM->getCAT_OBJREADER(), 0);
    EXPECT_EQ(pSM->getCAT_OBJWRITER(), 1);
    EXPECT_EQ(pSM->getCAT_RENDTOFILE(), 2);
    EXPECT_EQ(pSM->getCAT_SCEREADER(), 3);
    EXPECT_EQ(pSM->getCAT_SCEWRITER(), 4);

    EXPECT_EQ(pSM->getCOMP_NONE(), 0);
    EXPECT_EQ(pSM->getCOMP_GZIP(), 1);
    EXPECT_EQ(pSM->getCOMP_BZIP2(), 2);
    EXPECT_EQ(pSM->getCOMP_XZIP(), 3);

    // the C++ side uses the same numbers under the InOutHandler names
    EXPECT_EQ(InOutHandler::IOH_CAT_OBJREADER, 0);
    EXPECT_EQ(InOutHandler::IOH_CAT_OBJWRITER, 1);
    EXPECT_EQ(InOutHandler::IOH_CAT_RENDTOFILE, 2);
    EXPECT_EQ(InOutHandler::IOH_CAT_SCEREADER, 3);
    EXPECT_EQ(InOutHandler::IOH_CAT_SCEWRITER, 4);
    EXPECT_EQ(InOutHandler::COMP_NONE, 0);
    EXPECT_EQ(InOutHandler::COMP_GZIP, 1);
    EXPECT_EQ(InOutHandler::COMP_BZIP2, 2);
    EXPECT_EQ(InOutHandler::COMP_XZIP, 3);
}

// -----------------------------------------------------------------------
// Duplicate registration throws RuntimeException
// -----------------------------------------------------------------------

TEST(StreamManagerTest, RegisteringDuplicateAbiNameThrows)
{
    // SceneXMLReader and SceneXMLWriter were already registered by the test
    // environment. Registering either again must throw
    // qlib::RuntimeException via regIOHImpl().
    EXPECT_THROW(
        StreamManager::getInstance()->registReader<qsys::SceneXMLReader>(),
        qlib::RuntimeException);
    EXPECT_THROW(
        StreamManager::getInstance()->registWriter<qsys::SceneXMLWriter>(),
        qlib::RuntimeException);
}

// -----------------------------------------------------------------------
// Async load (thread-based) — loadObjectAsync / supplyDataAsync / waitLoadAsync
// -----------------------------------------------------------------------

// Full happy-path: the reader receives exactly the bytes that were supplied,
// and the object comes back without a source path (it was not read from a
// file the scene could reload).
TEST(StreamManagerTest, AsyncLoadDataReceivedCorrectly)
{
    auto pRdr = qlib::LScrSp<qsys::ObjReader>(new AsyncTestReader());
    int tid = StreamManager::getInstance()->loadObjectAsync(pRdr);
    EXPECT_GE(tid, 0);

    const std::string expected = "test payload 123";
    StreamManager::getInstance()->supplyDataAsync(
        tid,
        makeBuf(expected.c_str(), static_cast<int>(expected.size())),
        static_cast<int>(expected.size()));

    qsys::ObjectPtr pObj = StreamManager::getInstance()->waitLoadAsync(tid);
    ASSERT_FALSE(pObj.isnull());

    auto *pTyped = dynamic_cast<AsyncTestObject *>(pObj.get());
    ASSERT_NE(pTyped, nullptr);
    EXPECT_EQ(pTyped->m_data, expected);
    EXPECT_TRUE(pObj->getSource().isEmpty());
}

// Supply data in multiple chunks; all bytes must be received.
TEST(StreamManagerTest, AsyncLoadMultipleChunks)
{
    auto pRdr = qlib::LScrSp<qsys::ObjReader>(new AsyncTestReader());
    int tid = StreamManager::getInstance()->loadObjectAsync(pRdr);

    StreamManager::getInstance()->supplyDataAsync(
        tid, makeBuf("foo", 3), 3);
    StreamManager::getInstance()->supplyDataAsync(
        tid, makeBuf("bar", 3), 3);

    qsys::ObjectPtr pObj = StreamManager::getInstance()->waitLoadAsync(tid);
    ASSERT_FALSE(pObj.isnull());

    auto *pTyped = dynamic_cast<AsyncTestObject *>(pObj.get());
    ASSERT_NE(pTyped, nullptr);
    EXPECT_EQ(pTyped->m_data, std::string("foobar"));
}

// Supply zero bytes (empty pipe); object should still be returned.
TEST(StreamManagerTest, AsyncLoadEmptyData)
{
    auto pRdr = qlib::LScrSp<qsys::ObjReader>(new AsyncTestReader());
    int tid = StreamManager::getInstance()->loadObjectAsync(pRdr);
    // No supplyDataAsync call — pipe is closed immediately by waitLoadAsync.
    qsys::ObjectPtr pObj = StreamManager::getInstance()->waitLoadAsync(tid);
    EXPECT_FALSE(pObj.isnull());
}

// When the reader throws, waitLoadAsync must return a null ObjectPtr.
TEST(StreamManagerTest, AsyncLoadReaderExceptionReturnsNull)
{
    auto pRdr = qlib::LScrSp<qsys::ObjReader>(new ThrowingReader());
    int tid = StreamManager::getInstance()->loadObjectAsync(pRdr);

    // Supply some bytes so the thread's read() is actually called.
    StreamManager::getInstance()->supplyDataAsync(
        tid, makeBuf("x", 1), 1);

    qsys::ObjectPtr pObj = StreamManager::getInstance()->waitLoadAsync(tid);
    EXPECT_TRUE(pObj.isnull());
}

// An id that names no load: waiting gives null, and data supplied to it is
// dropped; neither crashes.
TEST(StreamManagerTest, UnknownAsyncLoadIDIsIgnored)
{
    qsys::ObjectPtr pObj = StreamManager::getInstance()->waitLoadAsync(99999);
    EXPECT_TRUE(pObj.isnull());

    EXPECT_NO_THROW(
        StreamManager::getInstance()->supplyDataAsync(
            99999, makeBuf("x", 1), 1));
}

// Each loadObjectAsync call returns a unique, non-negative ID.
TEST(StreamManagerTest, AsyncLoadReturnsDistinctIDs)
{
    auto pRdr1 = qlib::LScrSp<qsys::ObjReader>(new AsyncTestReader());
    auto pRdr2 = qlib::LScrSp<qsys::ObjReader>(new AsyncTestReader());

    int tid1 = StreamManager::getInstance()->loadObjectAsync(pRdr1);
    int tid2 = StreamManager::getInstance()->loadObjectAsync(pRdr2);

    EXPECT_GE(tid1, 0);
    EXPECT_GE(tid2, 0);
    EXPECT_NE(tid1, tid2);

    // Clean up both threads
    StreamManager::getInstance()->waitLoadAsync(tid1);
    StreamManager::getInstance()->waitLoadAsync(tid2);
}

// -----------------------------------------------------------------------
// toXML / fromXML (Camera round-trip via StreamManager)
// -----------------------------------------------------------------------

class StreamManagerXMLFixture : public ::testing::Test {
protected:
    qsys::ScenePtr m_pScene;
    qlib::uid_t m_sceneID;

    void SetUp() override
    {
        m_pScene = qsys::SceneManager::getInstance()->createScene();
        m_sceneID = m_pScene->getUID();
    }

    void TearDown() override
    {
        if (!m_pScene.isnull()) {
            m_pScene = qsys::ScenePtr();
            qsys::SceneManager::getInstance()->destroyScene(m_sceneID);
        }
    }
};

// toXML / fromXML preserves Camera properties through a full round-trip.
// Only properties without a QIF default (name, center, rotation) are always
// written to XML; properties with defaults (zoom, slab, distance) are only
// written when their "default flag" has been cleared via setDefaultPropFlag,
// which copyFrom() does but direct C++ setters do not.
TEST_F(StreamManagerXMLFixture, CameraRoundTripPreservesProperties)
{
    qsys::CameraPtr pCam(MB_NEW qsys::Camera);
    pCam->setName("testcam");
    pCam->setCenter(qlib::Vector4D(1.0, 2.0, 3.0));

    auto pXml = StreamManager::getInstance()->toXML(pCam);
    ASSERT_FALSE(pXml.isnull());

    auto pSObj = StreamManager::getInstance()->fromXML(pXml, m_sceneID);
    ASSERT_FALSE(pSObj.isnull());

    qsys::CameraPtr pRestored(pSObj, qlib::no_throw_tag());
    ASSERT_FALSE(pRestored.isnull());
    EXPECT_EQ(pRestored->getName(), LString("testcam"));
    qlib::Vector4D center = pRestored->getCenter();
    EXPECT_NEAR(center.x(), 1.0, 1e-6);
    EXPECT_NEAR(center.y(), 2.0, 1e-6);
    EXPECT_NEAR(center.z(), 3.0, 1e-6);
}

// arrayToXML with an empty variant array returns a non-null byte array.
TEST_F(StreamManagerXMLFixture, ArrayToXMLEmptyArrayReturnsNonNull)
{
    qlib::LVarArray objs(0);
    auto pXml = StreamManager::getInstance()->arrayToXML(objs);
    EXPECT_FALSE(pXml.isnull());
}

// -----------------------------------------------------------------------
// findCompatibleWriterNamesForObj
// -----------------------------------------------------------------------

// With no ObjWriter registered, result is empty regardless of the object ID.
TEST(StreamManagerTest, FindCompatibleWriterNamesForInvalidIDIsEmpty)
{
    LString result = StreamManager::getInstance()->findCompatibleWriterNamesForObj(99999);
    EXPECT_TRUE(result.isEmpty());
}

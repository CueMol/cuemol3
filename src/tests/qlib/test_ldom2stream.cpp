#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LDOM2Tree.hpp"
#include "qlib/LDOM2Stream.hpp"
#include "qlib/PipeStream.hpp"

#include <string>

using qlib::LDom2Node;
using qlib::LDom2Tree;
using qlib::LDom2OutStream;
using qlib::LDom2InStream;
using qlib::PipeStreamImpl;
using qlib::PipeInStream;
using qlib::PipeOutStream;
using qlib::LString;

static std::string drainPipe(PipeStreamImpl &impl)
{
    std::string result;
    char buf[256];
    while (impl.ready()) {
        int n = impl.read(buf, 0, sizeof buf);
        if (n <= 0) break;
        result.append(buf, static_cast<size_t>(n));
    }
    return result;
}

// Serialize a tree to XML string via PipeStreamImpl.
static std::string writeTree(LDom2Tree &tree)
{
    auto impl = qlib::sp<PipeStreamImpl>(new PipeStreamImpl());
    PipeOutStream raw_out;
    raw_out.setImpl(impl);
    LDom2OutStream out(raw_out);
    out.write(&tree);
    impl->o_close();
    return drainPipe(*impl);
}

// Parse an XML string into a tree via PipeStreamImpl.
// ChunkFilterImpl uses a 33-byte lookahead buffer, so the input must be longer
// than the END_OF_XML_MARKER (32 bytes + newline). Prepend the XML declaration
// to guarantee that without requiring each test to worry about length.
static void parseXML(const std::string &xml, LDom2Tree &tree)
{
    const std::string full = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n" + xml;
    auto impl = qlib::sp<PipeStreamImpl>(new PipeStreamImpl());
    impl->write(full.c_str(), 0, static_cast<int>(full.size()));
    impl->o_close();
    PipeInStream raw_in;
    raw_in.setImpl(impl);
    LDom2InStream in(raw_in);
    in.read(tree);
}

// Parse a complete document (e.g. the output of writeTree()).
static void parseRawXML(const std::string &xml, LDom2Tree &tree)
{
    auto impl = qlib::sp<PipeStreamImpl>(new PipeStreamImpl());
    impl->write(xml.c_str(), 0, static_cast<int>(xml.size()));
    impl->o_close();
    PipeInStream raw_in;
    raw_in.setImpl(impl);
    LDom2InStream in(raw_in);
    in.read(tree);
}

static const char *const XML_DECL = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n\n";

//
// LDom2Tree
//

TEST(LDom2Tree, CopyIsDeepAndIndependentOfTheOriginal)
{
    LDom2Tree orig("parent");
    orig.top()->setStrAttr("key", "original");

    LDom2Tree copy(orig);
    ASSERT_NE(copy.top(), orig.top());
    EXPECT_TRUE(copy.top()->getTagName().equals("parent"));
    EXPECT_TRUE(copy.top()->getStrAttr("key").equals("original"));

    copy.top()->setStrAttr("key", "modified");
    EXPECT_TRUE(orig.top()->getStrAttr("key").equals("original"));
}

// traverse() descends into the current child of the current node, and
// popNode() returns to the node it came from, one level at a time.
TEST(LDom2Tree, TraverseDescendsAndPopNodeReturns)
{
    LDom2Tree tree("root");
    EXPECT_EQ(tree.current(), tree.top());

    // appendChild() leaves the child cursor on the new node
    LDom2Node *child = tree.top()->appendChild("child");
    tree.traverse();
    EXPECT_EQ(tree.current(), child);

    LDom2Node *grandchild = child->appendChild("grandchild");
    tree.traverse();
    EXPECT_EQ(tree.current(), grandchild);

    tree.popNode();
    EXPECT_EQ(tree.current(), child);
    tree.popNode();
    EXPECT_EQ(tree.current(), tree.top());
}

TEST(LDom2Tree, TraverseNoChildThrows)
{
    LDom2Tree tree("root");
    // firstChild() must be called to initialize the child cursor
    tree.top()->firstChild();
    EXPECT_ANY_THROW(tree.traverse());
}

//
// LDom2OutStream: the text of the document
//

// A node without children, value and contents is one self-closing tag after
// the XML declaration.
TEST(LDom2OutStream, EmptyNodeIsASelfClosingTag)
{
    LDom2Tree tree("empty");
    EXPECT_EQ(writeTree(tree), std::string(XML_DECL) + "<empty/>\n");
}

// The layout of a document: "type" and "value" come first, then the
// attribute children in their order, then the element children, each on its
// own line and indented by one tab per level.
TEST(LDom2OutStream, WritesAttributesThenIndentedChildElements)
{
    LDom2Tree tree("scene");
    LDom2Node *top = tree.top();
    top->setStrAttr("name", "myobj");
    top->setTypeName("MyClass");
    top->setValue("42");
    LDom2Node *child = top->appendChild("child");
    child->setDefaultFlag(false);
    child->setStrAttr("x", "10");
    LDom2Node *leaf = child->appendChild("leaf");
    leaf->setDefaultFlag(false);
    leaf->setValue("deep");

    EXPECT_EQ(writeTree(tree),
              std::string(XML_DECL) +
                  "<scene type=\"MyClass\" value=\"42\" name=\"myobj\">\n"
                  "\t<child x=\"10\">\n"
                  "\t\t<leaf value=\"deep\"/>\n"
                  "\t</child>\n"
                  "</scene>\n");
}

// A child element that still has its default value is not written, and a
// parent left with nothing to write closes as an empty tag.
TEST(LDom2OutStream, DefaultChildSkipped)
{
    LDom2Tree tree("root");
    LDom2Node *child = tree.top()->appendChild("defaultprop");
    child->setDefaultFlag(true);

    EXPECT_EQ(writeTree(tree), std::string(XML_DECL) + "<root/>\n");
}

TEST(LDom2OutStream, WriteContentsAsCDATA)
{
    LDom2Tree tree("root");
    tree.top()->setContents("raw <content> & here");

    // the contents are not escaped
    EXPECT_EQ(writeTree(tree),
              std::string(XML_DECL) + "<root>\n<![CDATA[raw <content> & here]]></root>\n");
}

//
// LDom2InStream
//

// Reading a document that this writer did not produce: "value" becomes the
// node value (not an attribute child), "type" becomes the type name and
// stays readable as an attribute, the other attributes become attribute
// children, and elements nest.
TEST(LDom2InStream, ReadsAttributesValueTypeAndNestedElements)
{
    LDom2Tree tree;
    parseXML("<root type=\"MyType\" value=\"123\" a=\"1\" b=\"2\">"
             "<parent><child value=\"deep\"/></parent>"
             "<other value=\"2\"/>"
             "</root>",
             tree);

    LDom2Node *top = tree.top();
    EXPECT_TRUE(top->getTagName().equals("root"));
    EXPECT_TRUE(top->getTypeName().equals("MyType"));
    EXPECT_TRUE(top->getStrAttr("type").equals("MyType"));
    EXPECT_TRUE(top->getValue().equals("123"));
    EXPECT_EQ(top->findChild("value"), nullptr);
    EXPECT_TRUE(top->getStrAttr("a").equals("1"));
    EXPECT_TRUE(top->getStrAttr("b").equals("2"));
    // type, a, b, parent, other
    EXPECT_EQ(top->getChildCount(), 5);

    LDom2Node *parent = top->findChild("parent");
    ASSERT_NE(parent, nullptr);
    LDom2Node *child = parent->findChild("child");
    ASSERT_NE(child, nullptr);
    EXPECT_TRUE(child->getValue().equals("deep"));
    ASSERT_NE(top->findChild("other"), nullptr);
    EXPECT_TRUE(top->findChild("other")->getValue().equals("2"));
}

//
// Round trips
//

TEST(LDom2Stream, RoundTripKeepsTypeValueAttributesAndChildren)
{
    LDom2Tree orig("scene");
    orig.top()->setTypeName("MyType");
    orig.top()->setValue("3.14");
    orig.top()->setStrAttr("alpha", "hello");
    orig.top()->setStrAttr("beta", "world");
    for (int i = 0; i < 3; ++i) {
        LDom2Node *c = orig.top()->appendChild(LString::format("child%d", i));
        c->setDefaultFlag(false);
        c->setValue(LString::format("%d", i * 10));
        c->setStrAttr("x", LString::format("%d", i + 7));
    }

    LDom2Tree result;
    parseRawXML(writeTree(orig), result);

    LDom2Node *top = result.top();
    EXPECT_TRUE(top->getTagName().equals("scene"));
    EXPECT_TRUE(top->getTypeName().equals("MyType"));
    EXPECT_TRUE(top->getValue().equals("3.14"));
    EXPECT_TRUE(top->getStrAttr("alpha").equals("hello"));
    EXPECT_TRUE(top->getStrAttr("beta").equals("world"));
    for (int i = 0; i < 3; ++i) {
        LString tag = LString::format("child%d", i);
        LDom2Node *c = top->findChild(tag);
        ASSERT_NE(c, nullptr) << "child not found: " << tag.c_str();
        EXPECT_TRUE(c->getValue().equals(LString::format("%d", i * 10)));
        EXPECT_TRUE(c->getStrAttr("x").equals(LString::format("%d", i + 7)));
    }
}

// The five characters XML reserves are written as entities and come back as
// themselves.
TEST(LDom2Stream, RoundTripOfReservedCharactersInAnAttrValue)
{
    LDom2Tree orig("root");
    const LString text("a&b<c>\"d'e");
    orig.top()->setStrAttr("data", text);

    const std::string xml = writeTree(orig);
    EXPECT_NE(xml.find("data=\"a&amp;b&lt;c&gt;&quot;d&apos;e\""), std::string::npos) << xml;

    LDom2Tree result;
    parseRawXML(xml, result);
    EXPECT_TRUE(result.top()->getStrAttr("data").equals(text));
}

// Attribute values holding LF / CR / TAB must come back bit-identical: the
// writer emits them as character references, since an XML parser normalizes
// literal whitespace control chars inside an attribute value to spaces.
TEST(LDom2OutStream, EscapeNewlineInAttrValueRoundTrip)
{
    LDom2Tree orig("root");
    const LString text("a\nb\tc\r\nd");
    orig.top()->setStrAttr("spec", text);

    const std::string xml = writeTree(orig);
    EXPECT_NE(xml.find("spec=\"a&#10;b&#9;c&#13;&#10;d\""), std::string::npos) << xml;

    LDom2Tree result;
    parseRawXML(xml, result);
    EXPECT_TRUE(result.top()->getStrAttr("spec").equals(text));
}

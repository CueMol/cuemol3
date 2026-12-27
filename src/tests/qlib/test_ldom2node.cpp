#include <gtest/gtest.h>
#include <common.h>
#include "qlib/LDOM2Tree.hpp"

using qlib::LDom2Node;
using qlib::LString;

// Helper: create a node with a given tag and string value as a child attr
static LDom2Node *makeAttrNode(const LString &tag, const LString &val)
{
    LDom2Node *p = new LDom2Node();
    p->setTagName(tag);
    p->setValue(val);
    p->setAttrFlag(true);
    return p;
}

TEST(LDom2Node, FindChildReturnsTheChildWithTheTagOrNull)
{
    LDom2Node parent;
    EXPECT_EQ(parent.findChild("beta"), nullptr);

    parent.appendChild(makeAttrNode("alpha", "hello"));
    LDom2Node *beta = makeAttrNode("beta", "world");
    parent.appendChild(beta);

    EXPECT_EQ(parent.getChildCount(), 2);
    EXPECT_EQ(parent.findChild("beta"), beta);
    EXPECT_EQ(parent.findChild("nonexistent"), nullptr);
}

// getStrAttr() gives the value of the child with the tag; a missing child
// and a child without a value both read as the empty string.
TEST(LDom2Node, GetStrAttr)
{
    LDom2Node parent;
    parent.appendChild(makeAttrNode("name", "foo"));
    parent.appendChild(makeAttrNode("value", "42"));
    LDom2Node *novalue = new LDom2Node();
    novalue->setTagName("empty");
    parent.appendChild(novalue);

    EXPECT_TRUE(parent.getStrAttr("name").equals("foo"));
    EXPECT_TRUE(parent.getStrAttr("value").equals("42"));
    EXPECT_TRUE(parent.getStrAttr("missing").isEmpty());
    EXPECT_TRUE(parent.getStrAttr("empty").isEmpty());
}

// "true" and "yes" in any case are true; everything else, a missing
// attribute included, is false.
TEST(LDom2Node, GetBoolAttr)
{
    LDom2Node parent;
    parent.appendChild(makeAttrNode("flag", "true"));
    parent.appendChild(makeAttrNode("upper", "TRUE"));
    parent.appendChild(makeAttrNode("yes", "Yes"));
    parent.appendChild(makeAttrNode("nope", "false"));
    parent.appendChild(makeAttrNode("one", "1"));

    EXPECT_TRUE(parent.getBoolAttr("flag"));
    EXPECT_TRUE(parent.getBoolAttr("upper"));
    EXPECT_TRUE(parent.getBoolAttr("yes"));
    EXPECT_FALSE(parent.getBoolAttr("nope"));
    EXPECT_FALSE(parent.getBoolAttr("one"));
    EXPECT_FALSE(parent.getBoolAttr("missing"));
}

TEST(LDom2Node, CopyIsDeepAndIndependentOfTheOriginal)
{
    LDom2Node orig;
    orig.setTagName("root");
    orig.appendChild(makeAttrNode("x", "10"));
    orig.appendChild(makeAttrNode("y", "20"));

    LDom2Node copy(orig);
    EXPECT_TRUE(copy.getTagName().equals("root"));
    ASSERT_EQ(copy.getChildCount(), 2);
    ASSERT_NE(copy.findChild("x"), nullptr);
    EXPECT_NE(copy.findChild("x"), orig.findChild("x"));
    EXPECT_TRUE(copy.getStrAttr("x").equals("10"));
    EXPECT_TRUE(copy.getStrAttr("y").equals("20"));

    copy.findChild("x")->setValue("modified");
    EXPECT_TRUE(orig.getStrAttr("x").equals("10"));
}

TEST(LDom2Node, RemoveChildDropsOnlyTheNamedChild)
{
    LDom2Node parent;
    parent.appendChild(makeAttrNode("a", "1"));
    parent.appendChild(makeAttrNode("b", "2"));

    EXPECT_FALSE(parent.removeChild("nonexistent"));
    EXPECT_EQ(parent.getChildCount(), 2);

    EXPECT_TRUE(parent.removeChild("a"));
    EXPECT_EQ(parent.getChildCount(), 1);
    EXPECT_EQ(parent.findChild("a"), nullptr);
    EXPECT_NE(parent.findChild("b"), nullptr);
}

// True only when every child is consumed; a node without children counts as
// consumed.
TEST(LDom2Node, IsChildrenConsumed)
{
    LDom2Node parent;
    EXPECT_TRUE(parent.isChildrenConsumed());

    LDom2Node *c1 = makeAttrNode("a", "1");
    LDom2Node *c2 = makeAttrNode("b", "2");
    parent.appendChild(c1);
    parent.appendChild(c2);
    c1->setConsumed(true);
    EXPECT_FALSE(parent.isChildrenConsumed());

    c2->setConsumed(true);
    EXPECT_TRUE(parent.isChildrenConsumed());
}

// The messages of the whole subtree, one per line, the children's before the
// node's own; empty when nothing was reported.
TEST(LDom2Node, GetErrorMsgsCollectsTheSubtree)
{
    LDom2Node parent;
    LDom2Node *child = new LDom2Node();
    child->setTagName("child");
    parent.appendChild(child);
    EXPECT_TRUE(parent.getErrorMsgs().isEmpty());

    parent.appendErrMsg("error in parent");
    child->appendErrMsg("error in %s", "child");
    EXPECT_STREQ(parent.getErrorMsgs().c_str(), "error in child\nerror in parent\n");
}

TEST(LDom2Node, SetStrAttrOverwrite)
{
    LDom2Node parent;
    parent.setStrAttr("key", "first");
    parent.setStrAttr("key", "second");
    // Only one child for this key, value overwritten
    EXPECT_TRUE(parent.getStrAttr("key").equals("second"));
    EXPECT_EQ(parent.getChildCount(), 1);
}

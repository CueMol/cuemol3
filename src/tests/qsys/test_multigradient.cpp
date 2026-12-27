#include <gtest/gtest.h>
#include <common.h>
#include "qsys/MultiGradient.hpp"
#include <gfx/SolidColor.hpp>
#include <limits>

using qsys::MultiGradient;
using qsys::MultiGradientPtr;

namespace {

gfx::ColorPtr makeColor(double r, double g, double b)
{
    return gfx::SolidColor::createRGB(r, g, b, 1.0);
}

}  // namespace

// Nodes are kept sorted by value; insert() answers the index the node took.
TEST(MultiGradientTest, InsertKeepsTheNodesSortedAndReturnsTheIndex)
{
    MultiGradient mg;
    EXPECT_EQ(mg.insert(0.0, makeColor(1, 0, 0)), 0);
    EXPECT_EQ(mg.insert(1.0, makeColor(0, 1, 0)), 1);
    // 0.5 goes between them
    EXPECT_EQ(mg.insert(0.5, makeColor(0, 0, 1)), 1);

    ASSERT_EQ(mg.getSize(), 3);
    EXPECT_DOUBLE_EQ(mg.getValueAt(0), 0.0);
    EXPECT_DOUBLE_EQ(mg.getValueAt(1), 0.5);
    EXPECT_DOUBLE_EQ(mg.getValueAt(2), 1.0);
    EXPECT_EQ(mg.getColorAt(1)->b(), 255);
}

TEST(MultiGradientTest, InsertDuplicateReturnsMinusOne)
{
    MultiGradient mg;
    mg.insert(0.5, makeColor(1, 0, 0));
    int idx = mg.insert(0.5, makeColor(0, 1, 0));
    EXPECT_EQ(idx, -1);
    EXPECT_EQ(mg.getSize(), 1);
}

TEST(MultiGradientTest, RemoveAt)
{
    MultiGradient mg;
    mg.insert(0.0, makeColor(1, 0, 0));
    mg.insert(1.0, makeColor(0, 1, 0));

    // an index past the nodes removes nothing
    EXPECT_FALSE(mg.removeAt(5));
    EXPECT_EQ(mg.getSize(), 2);

    EXPECT_TRUE(mg.removeAt(0));
    EXPECT_EQ(mg.getSize(), 1);
    EXPECT_DOUBLE_EQ(mg.getValueAt(0), 1.0);
}

// Without two nodes there is nothing to interpolate: an empty gradient is
// black and a single node colours every value.
TEST(MultiGradientTest, GetColorOfADegenerateGradient)
{
    MultiGradient mg;
    gfx::ColorPtr col = mg.getColor(0.5);
    ASSERT_FALSE(col.isnull());
    EXPECT_EQ(col->r(), 0);
    EXPECT_EQ(col->g(), 0);
    EXPECT_EQ(col->b(), 0);

    mg.insert(0.5, makeColor(1, 0, 0));
    // below, at, and above the single node all return that node's color
    EXPECT_EQ(mg.getColor(0.0)->r(), 255);
    EXPECT_EQ(mg.getColor(0.5)->r(), 255);
    EXPECT_EQ(mg.getColor(1.0)->r(), 255);
}

// A value outside the nodes takes the colour of the nearest end.
TEST(MultiGradientTest, GetColorOutsideTheNodesClampsToTheEndColors)
{
    MultiGradient mg;
    mg.insert(0.3, makeColor(1, 0, 0));
    mg.insert(0.7, makeColor(0, 1, 0));

    gfx::ColorPtr below = mg.getColor(0.0);
    EXPECT_EQ(below->r(), 255);
    EXPECT_EQ(below->g(), 0);

    gfx::ColorPtr above = mg.getColor(1.0);
    EXPECT_EQ(above->r(), 0);
    EXPECT_EQ(above->g(), 255);
}

// Between two nodes the colour is the linear mix of the two, weighted by the
// position in that interval (not in the whole gradient).
TEST(MultiGradientTest, GetColorBetweenNodesInterpolatesLinearly)
{
    MultiGradient mg;
    mg.insert(0.0, makeColor(1, 0, 0));
    mg.insert(1.0, makeColor(0, 1, 0));
    mg.insert(3.0, makeColor(0, 0, 1));

    // a quarter of the way from green (1.0) to blue (3.0)
    gfx::ColorPtr col = mg.getColor(1.5);
    EXPECT_EQ(col->r(), 0);
    EXPECT_NEAR(col->g(), 191, 1);
    EXPECT_NEAR(col->b(), 64, 1);

    // on a node: that node's colour
    gfx::ColorPtr onNode = mg.getColor(1.0);
    EXPECT_EQ(onNode->r(), 0);
    EXPECT_EQ(onNode->g(), 255);
    EXPECT_EQ(onNode->b(), 0);
}

TEST(MultiGradientTest, CreateDefaultS)
{
    MultiGradientPtr pMg = MultiGradient::createDefaultS();
    ASSERT_FALSE(pMg.isnull());
    EXPECT_EQ(pMg->getSize(), 1);
    EXPECT_DOUBLE_EQ(pMg->getValueAt(0), 0.0);
}

// ---- getNodesJSON / setNodesJSON ----

TEST(MultiGradientJSONTest, RoundTrip)
{
    MultiGradient src;
    src.insert(0.0, makeColor(1, 0, 0));
    src.insert(0.5, makeColor(0, 1, 0));
    src.insert(1.25, makeColor(0, 0, 1));

    // r, g and b are for the reader (the gradient editor); the setter takes
    // the colour from "color" alone
    qlib::LString json = src.getNodesJSON();
    EXPECT_EQ(json, qlib::LString(
        "[{\"value\":0,\"color\":\"#FF0000\",\"r\":255,\"g\":0,\"b\":0},"
        "{\"value\":0.5,\"color\":\"#00FF00\",\"r\":0,\"g\":255,\"b\":0},"
        "{\"value\":1.25,\"color\":\"#0000FF\",\"r\":0,\"g\":0,\"b\":255}]"));

    MultiGradient dst;
    dst.setNodesJSON(json);

    ASSERT_EQ(dst.getSize(), 3);
    // sorted order and values preserved
    EXPECT_DOUBLE_EQ(dst.getValueAt(0), 0.0);
    EXPECT_DOUBLE_EQ(dst.getValueAt(1), 0.5);
    EXPECT_DOUBLE_EQ(dst.getValueAt(2), 1.25);
    // colors preserved
    EXPECT_EQ(dst.getColorAt(0)->r(), 255);
    EXPECT_EQ(dst.getColorAt(0)->g(), 0);
    EXPECT_EQ(dst.getColorAt(1)->g(), 255);
    EXPECT_EQ(dst.getColorAt(2)->b(), 255);
}

TEST(MultiGradientJSONTest, SetNodesJSONSortsAndSkipsDuplicates)
{
    MultiGradient mg;
    mg.setNodesJSON(
        "[{\"value\":1.0,\"color\":\"#0000FF\"},"
        "{\"value\":0.0,\"color\":\"#FF0000\"},"
        "{\"value\":1.0,\"color\":\"#00FF00\"}]");

    // duplicate value 1.0 is skipped; nodes are sorted by value
    ASSERT_EQ(mg.getSize(), 2);
    EXPECT_DOUBLE_EQ(mg.getValueAt(0), 0.0);
    EXPECT_DOUBLE_EQ(mg.getValueAt(1), 1.0);
    EXPECT_EQ(mg.getColorAt(0)->r(), 255);
    EXPECT_EQ(mg.getColorAt(1)->b(), 255);
}

TEST(MultiGradientJSONTest, SetNodesJSONEmptyArrayClears)
{
    MultiGradient mg;
    mg.insert(0.0, makeColor(1, 0, 0));
    mg.insert(1.0, makeColor(0, 1, 0));
    mg.setNodesJSON("[]");
    EXPECT_EQ(mg.getSize(), 0);
    // and an empty gradient writes the empty array back
    EXPECT_EQ(mg.getNodesJSON(), qlib::LString("[]"));
}

TEST(MultiGradientJSONTest, SetNodesJSONInvalidJSONThrows)
{
    MultiGradient mg;
    mg.insert(0.0, makeColor(1, 0, 0));
    EXPECT_THROW(mg.setNodesJSON("not a json"), qlib::RuntimeException);
    // original data is untouched on error
    EXPECT_EQ(mg.getSize(), 1);
}

// A node needs a value and a parseable colour.
TEST(MultiGradientJSONTest, SetNodesJSONMalformedNodeThrows)
{
    MultiGradient mg;
    EXPECT_THROW(
        mg.setNodesJSON("[{\"value\":0.0,\"color\":\"#zzz***\"}]"),
        qlib::RuntimeException);
    EXPECT_THROW(mg.setNodesJSON("[{\"value\":0.0}]"), qlib::RuntimeException);
    EXPECT_THROW(mg.setNodesJSON("[{\"color\":\"#FF0000\"}]"),
                 qlib::RuntimeException);
    EXPECT_EQ(mg.getSize(), 0);
}

TEST(MultiGradientJSONTest, NamedColorRoundTrip)
{
    MultiGradient mg;
    mg.setNodesJSON("[{\"value\":0.5,\"color\":\"red\"}]");
    ASSERT_EQ(mg.getSize(), 1);

    // named color is kept as a symbolic name in the color field
    qlib::LString json = mg.getNodesJSON();
    EXPECT_TRUE(json.indexOf("\"color\":\"red\"") >= 0);

    MultiGradient mg2;
    mg2.setNodesJSON(json);
    ASSERT_EQ(mg2.getSize(), 1);
    EXPECT_DOUBLE_EQ(mg2.getValueAt(0), 0.5);
}

// A NaN density matched no interval and the lookup walked past end() before
// hitting the "should not be reached" assert.
TEST(MultiGradientTest, GetColorWithNaNReturnsAColor)
{
    MultiGradient mg;
    mg.insert(0.0, makeColor(1, 0, 0));
    mg.insert(1.0, makeColor(0, 1, 0));
    gfx::ColorPtr col = mg.getColor(std::numeric_limits<double>::quiet_NaN());
    EXPECT_FALSE(col.isnull());
}

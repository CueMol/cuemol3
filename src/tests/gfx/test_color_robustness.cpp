#include <gtest/gtest.h>
#include <common.h>
#include <memory>
#include "qlib/LDOM2Tree.hpp"
#include "gfx/AbstractColor.hpp"
#include "gfx/ColCompiler.hpp"
#include "gfx/ColorTable.hpp"
#include "gfx/GradientColor.hpp"
#include "gfx/SolidColor.hpp"

using gfx::AbstractColor;
using gfx::ColCompiler;
using gfx::ColorPtr;
using gfx::ColorTable;
using gfx::GradientColor;
using gfx::SolidColor;
using qlib::LString;

// A freshly created GradientColor (createObj("GradientColor") from a
// script) has no component colors yet; reading its material property
// must not dereference them.
TEST(GradientColor, MaterialOfEmptyGradientIsEmpty)
{
    GradientColor col;
    EXPECT_STREQ(col.getMaterial().c_str(), "");
}

// A color node whose value does not compile must not be dereferenced
// while its modifier children are applied.
TEST(AbstractColor, FromNodeWithInvalidValueReturnsNull)
{
    qlib::LDom2Node node;
    node.setTagName("col");
    node.setValue("this is not a color");
    qlib::LDom2Node *pMod = new qlib::LDom2Node();
    pMod->setTagName("material");
    pMod->setValue("shiny");
    node.appendChild(pMod);

    AbstractColor *pCol = AbstractColor::fromNode(&node);
    EXPECT_EQ(pCol, nullptr);
    delete pCol;
}


// The CLUT index must not wrap when an export needs more than 32768
// distinct colors (a large molecule with a continuous gradient).
TEST(ColorTable, MoreThanShortMaxEntries)
{
    ColorTable ct;
    const int n = 40000;
    ColorTable::elem_t last;
    for (int i = 0; i < n; ++i) {
        const double r = double(i % 256) / 255.0;
        const double g = double((i / 256) % 256) / 255.0;
        const double b = double((i / 65536) % 256) / 255.0;
        last = ct.newColor(ColorPtr(MB_NEW SolidColor(r, g, b, 1.0)), LString());
    }
    ASSERT_EQ(ct.size(), n);
    EXPECT_GE(last.cid1, 32768);

    ColorPtr pCol;
    ASSERT_TRUE(ct.getColor(last, pCol));
    ASSERT_FALSE(pCol.isnull());
    EXPECT_NEAR(pCol->fr(), double((n - 1) % 256) / 255.0, 1e-6);
}

// A gradient colour is col1 * rho + col2 * (1 - rho), channel by channel,
// alpha included: rho = 1 is the first colour, rho = 0 the second.
TEST(GradientColor, InterpolatesEachChannelBetweenItsTwoColours)
{
    ColorPtr pCol1(MB_NEW SolidColor(200, 100, 0, 200));
    ColorPtr pCol2(MB_NEW SolidColor(100, 200, 40, 0));

    GradientColor quarter(pCol1, pCol2, 0.25);
    EXPECT_EQ(quarter.r(), 125);
    EXPECT_EQ(quarter.g(), 175);
    EXPECT_EQ(quarter.b(), 30);
    EXPECT_EQ(quarter.a(), 50);

    EXPECT_EQ(GradientColor(pCol1, pCol2, 1.0).getCode(), pCol1->getCode());
    EXPECT_EQ(GradientColor(pCol1, pCol2, 0.0).getCode(), pCol2->getCode());
}

// The mix is truncated, not rounded, and a channel equal on both sides comes
// back unchanged (3 * 0.3 + 3 * 0.7 is below 3 in floating point).
TEST(GradientColor, MixTruncatesAndKeepsAnEqualChannel)
{
    ColorPtr pCol1(MB_NEW SolidColor(255, 0, 3, 255));
    ColorPtr pCol2(MB_NEW SolidColor(0, 255, 3, 0));

    // r: 76.5, g: 178.5, a: 76.5
    EXPECT_EQ(GradientColor(pCol1, pCol2, 0.3).getCode(), gfx::makeRGBACode(76, 178, 3, 76));
}

// There is one material for the whole gradient, that of the first colour.
TEST(GradientColor, MaterialIsThatOfTheFirstColour)
{
    SolidColor *pMetal = MB_NEW SolidColor(255, 0, 0);
    pMetal->setMaterial("metal");
    SolidColor *pGlass = MB_NEW SolidColor(0, 0, 255);
    pGlass->setMaterial("glass");

    GradientColor col{ColorPtr(pMetal), ColorPtr(pGlass), 0.0};
    EXPECT_STREQ(col.getMaterial().c_str(), "metal");
}

// A colour cannot be computed before both components are set.
TEST(GradientColor, ReadingAnEmptyGradientThrows)
{
    GradientColor col;
    EXPECT_THROW(col.getCode(), qlib::NullPointerException);
    col.setGradColor1(ColorPtr(MB_NEW SolidColor(255, 0, 0)));
    EXPECT_THROW(col.getCode(), qlib::NullPointerException);
}

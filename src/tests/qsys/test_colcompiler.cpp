#include <gtest/gtest.h>
#include <common.h>
#include <memory>
#include "gfx/AbstractColor.hpp"
#include "gfx/ColCompiler.hpp"

using gfx::AbstractColor;
using gfx::ColCompiler;

// Modifiers collected while parsing a color that then fails to compile
// must not leak into the next color compiled by the singleton. Named
// colors are used because only they carry a writable material property;
// the qsys environment provides the named-color resolver (StyleMgr).
TEST(ColCompiler, FailedCompileDoesNotLeakModifiersIntoNextColor)
{
    std::unique_ptr<AbstractColor> pBad(ColCompiler::compileS("red{material:foo;alpha"));
    EXPECT_EQ(pBad.get(), nullptr);

    std::unique_ptr<AbstractColor> pBlue(ColCompiler::compileS("blue"));
    ASSERT_NE(pBlue.get(), nullptr);
    EXPECT_STREQ(pBlue->getMaterial().c_str(), "");

    std::unique_ptr<AbstractColor> pMod(ColCompiler::compileS("blue{material:foo}"));
    ASSERT_NE(pMod.get(), nullptr);
    EXPECT_STREQ(pMod->getMaterial().c_str(), "foo");
}

// The colour syntax: which strings compile, and to which colour. One row
// per rule of the grammar. Channels are 0-255; -1 skips the value: a
// colour name (this suite runs without a system configuration, so no style
// defines one; the values of named colours are checked in
// modules/molstr/test_named_color.cpp) and the per-molecule reference.
TEST(ColCompiler, SyntaxTable)
{
    struct Row
    {
        const char *str;
        bool ok;
        int r, g, b, a;
    };
    const Row rows[] = {
        // #RGB and #RRGGBB, any letter case
        {"#abc", true, 170, 187, 204, 255},
        {"#AbCdEf", true, 171, 205, 239, 255},
        {"#ggg", false, 0, 0, 0, 0},
        // rgb() / rgba(): components 0-1, keyword in one case
        {"rgb(0.25, 0.5, 0.75)", true, 64, 128, 191, 255},
        {"RGB(0.5, 0.5, 0.5)", true, 128, 128, 128, 255},
        {"rgba(1.0, 0.0, 0.0, 0.5)", true, 255, 0, 0, 128},
        {"Rgb(1.0, 0.0, 0.0)", false, 0, 0, 0, 0},
        {"rgb(1.0, 0.0)", false, 0, 0, 0, 0},
        {"rgb(1.0; 0.0; 0.0)", false, 0, 0, 0, 0},
        // hsb() / hsba(): hue in degrees
        {"hsb(120.0, 1.0, 1.0)", true, 0, 255, 0, 255},
        {"hsb(0.0, 1.0, 0.5)", true, 128, 0, 0, 255},
        {"hsba(240.0, 1.0, 1.0, 0.5)", true, 0, 0, 255, 128},
        {"hsb(0.0, 1.0)", false, 0, 0, 0, 0},
        // names, resolved by the style manager
        {"orange", true, -1, -1, -1, -1},
        {" red", true, -1, -1, -1, -1},
        {"color_1", true, -1, -1, -1, -1},
        {"red blue", false, 0, 0, 0, 0},
        // the per-molecule colour reference
        {"$molcol", true, -1, -1, -1, -1},
        {"$mol col", false, 0, 0, 0, 0},
        // modifiers
        {"red{alpha: 0.5}", true, -1, -1, -1, -1},
        {"red{alpha: 0.5", false, 0, 0, 0, 0},
        // nothing to compile
        {"", false, 0, 0, 0, 0},
        {"   ", false, 0, 0, 0, 0},
    };

    for (const Row &row : rows) {
        std::unique_ptr<AbstractColor> pCol(ColCompiler::compileS(row.str));
        ASSERT_EQ(pCol.get() != nullptr, row.ok) << "\"" << row.str << "\"";
        if (!row.ok || row.r < 0) continue;
        EXPECT_EQ(pCol->r(), row.r) << "\"" << row.str << "\"";
        EXPECT_EQ(pCol->g(), row.g) << "\"" << row.str << "\"";
        EXPECT_EQ(pCol->b(), row.b) << "\"" << row.str << "\"";
        EXPECT_EQ(pCol->a(), row.a) << "\"" << row.str << "\"";
    }
}

// What a colour writes (into a scene file, a style) compiles back to the
// same colour: opaque and translucent, RGB and HSB, and a named colour
// keeps its name and its modifiers instead of turning into a value.
TEST(ColCompiler, WrittenFormCompilesBackToTheSameColour)
{
    for (const char *src : {"#123456", "rgba(0.25, 0.5, 0.75, 0.5)", "hsb(120, 0.5, 0.75)",
                            "hsba(240, 1, 1, 0.25)", "orange{alpha:0.5;material:foo}"}) {
        std::unique_ptr<AbstractColor> pFirst(ColCompiler::compileS(src));
        ASSERT_NE(pFirst.get(), nullptr) << src;
        const qlib::LString written = pFirst->toString();

        std::unique_ptr<AbstractColor> pSecond(ColCompiler::compileS(written));
        ASSERT_NE(pSecond.get(), nullptr) << src << " -> " << written.c_str();
        EXPECT_EQ(pSecond->getCode(), pFirst->getCode()) << src << " -> " << written.c_str();
        EXPECT_STREQ(pSecond->getMaterial().c_str(), pFirst->getMaterial().c_str()) << src;
    }

    std::unique_ptr<AbstractColor> pNamed(ColCompiler::compileS("orange{alpha:0.5;material:foo}"));
    ASSERT_NE(pNamed.get(), nullptr);
    EXPECT_TRUE(pNamed->toString().startsWith("orange{")) << pNamed->toString().c_str();
}

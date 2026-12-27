// -*-Mode: C++;-*-
//
// Colour names resolve through the default style the system configuration
// loads, and a modifier applies to the resolved colour. (The grammar of
// colour strings is covered in qsys/test_colcompiler.cpp, a suite that
// runs without a configuration and so cannot resolve a name.)
//

#include <gtest/gtest.h>
#include <common.h>
#include <memory>
#include "gfx/AbstractColor.hpp"
#include "gfx/ColCompiler.hpp"

using gfx::AbstractColor;
using gfx::ColCompiler;

TEST(NamedColor, NamesResolveThroughTheDefaultStyle)
{
    struct Row
    {
        const char *str;
        int r, g, b, a;
    };
    const Row rows[] = {
        {"red", 255, 0, 0, 255},
        {"green", 0, 128, 0, 255},  // the HTML green, not #00FF00
        {"orange", 255, 165, 0, 255},
        {"pink", 255, 192, 203, 255},
        {"red{alpha: 0.5}", 255, 0, 0, 128},
        // mod_h turns the hue (degrees), mod_s / mod_b are added to the
        // saturation / brightness; green has the brightness 128/255
        {"red{mod_h: 120.0}", 0, 255, 0, 255},
        {"red{mod_s: -0.5}", 255, 128, 128, 255},
        {"green{mod_b: 0.2}", 0, 179, 0, 255},
        {"green{mod_b: -0.2}", 0, 77, 0, 255},
    };
    for (const Row &row : rows) {
        std::unique_ptr<AbstractColor> pCol(ColCompiler::compileS(row.str));
        ASSERT_NE(pCol.get(), nullptr) << row.str;
        EXPECT_EQ(pCol->r(), row.r) << row.str;
        EXPECT_EQ(pCol->g(), row.g) << row.str;
        EXPECT_EQ(pCol->b(), row.b) << row.str;
        EXPECT_EQ(pCol->a(), row.a) << row.str;
    }
}

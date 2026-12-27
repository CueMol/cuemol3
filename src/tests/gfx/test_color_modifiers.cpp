// -*-Mode: C++;-*-
//
// The {key: value; ...} part of a colour string, on colours that need no
// style to resolve. (The grammar is covered in qsys/test_colcompiler.cpp,
// the modifiers of a named colour in modules/molstr/test_named_color.cpp.)
//

#include <gtest/gtest.h>
#include <common.h>
#include <memory>
#include "gfx/AbstractColor.hpp"
#include "gfx/ColCompiler.hpp"
#include "gfx/MolColorRef.hpp"
#include "gfx/SolidColor.hpp"

using gfx::AbstractColor;
using gfx::ColCompiler;
using gfx::ColorPtr;
using gfx::MolColorRef;
using gfx::SolidColor;

// alpha and material apply to a colour in any notation, and a key the colour
// has no property for is ignored without failing the others.
TEST(ColorModifiers, ApplyToEveryNotationAndIgnoreAnUnknownKey)
{
    struct Row
    {
        const char *str;
        quint32 code;  // AARRGGBB
        const char *material;
    };
    const Row rows[] = {
        {"#ff0000{alpha: 0.5; material: glossy}", 0x80FF0000u, "glossy"},
        {"rgb(0.0, 1.0, 0.0){alpha: 0.75; material: shiny}", 0xBF00FF00u, "shiny"},
        // the keyword is also accepted in upper case
        {"HSB(240.0, 1.0, 1.0){alpha: 0.5; material: matte}", 0x800000FFu, "matte"},
        {"rgb(1.0, 0.0, 0.0){alpha: 0.5; brightness: 1.2}", 0x80FF0000u, ""},
    };
    for (const Row &row : rows) {
        std::unique_ptr<AbstractColor> pCol(ColCompiler::compileS(row.str));
        ASSERT_NE(pCol.get(), nullptr) << row.str;
        EXPECT_EQ(pCol->getCode(), row.code) << row.str;
        EXPECT_STREQ(pCol->getMaterial().c_str(), row.material) << row.str;
    }
}

// "$molcol" stands for the colour of the molecule: a translucent grey until
// it is resolved, then that colour with the modifiers applied (mod_h in
// degrees, mod_s and mod_b added to the saturation and the brightness).
TEST(ColorModifiers, MolColorReferenceModifiesTheColourItStandsFor)
{
    const ColorPtr pRed(MB_NEW SolidColor(255, 0, 0));

    std::unique_ptr<AbstractColor> pPlain(ColCompiler::compileS("$molcol"));
    const auto *pPlainRef = dynamic_cast<const MolColorRef *>(pPlain.get());
    ASSERT_NE(pPlainRef, nullptr);
    EXPECT_EQ(pPlainRef->getCode(), 0x7F7F7F7Fu);
    EXPECT_EQ(pPlainRef->modifyColor(pRed)->getCode(), 0xFFFF0000u);

    std::unique_ptr<AbstractColor> pMod(ColCompiler::compileS(
        "$molcol{alpha: 0.5; material: shiny; mod_h: 120.0; mod_s: -0.5; mod_b: -0.2}"));
    const auto *pModRef = dynamic_cast<const MolColorRef *>(pMod.get());
    ASSERT_NE(pModRef, nullptr);
    const ColorPtr pRes = pModRef->modifyColor(pRed);
    // hsb(0,1,1) -> hsb(120,0.5,0.8) = rgb(0.4,0.8,0.4)
    EXPECT_EQ(pRes->getCode(), 0x8066CC66u);
    EXPECT_STREQ(pRes->getMaterial().c_str(), "shiny");
}

// A hue is an angle: turning it back by 120 degrees from red gives blue,
// for a hue written out and for a hue modifier alike. (A negative hue used
// to come out as magenta whatever its value.)
TEST(ColorModifiers, NegativeHueWrapsAround)
{
    std::unique_ptr<AbstractColor> pHsb(ColCompiler::compileS("hsb(-120, 1, 1)"));
    ASSERT_NE(pHsb.get(), nullptr);
    EXPECT_EQ(pHsb->getCode(), 0xFF0000FFu);

    const ColorPtr pRed(MB_NEW SolidColor(255, 0, 0));
    std::unique_ptr<AbstractColor> pMod(ColCompiler::compileS("$molcol{mod_h: -120.0}"));
    const auto *pModRef = dynamic_cast<const MolColorRef *>(pMod.get());
    ASSERT_NE(pModRef, nullptr);
    EXPECT_EQ(pModRef->modifyColor(pRed)->getCode(), 0xFF0000FFu);
}

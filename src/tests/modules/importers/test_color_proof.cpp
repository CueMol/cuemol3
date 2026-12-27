// -*-Mode: C++;-*-
//
// Colour proofing of a scene: with a CMYK profile set, a colour has a
// device colour (what it looks like when printed) and may be out of the
// gamut. (This lives in a suite that reads the system configuration, which
// names where the profiles are.)
//

#include <gtest/gtest.h>
#include <common.h>
#include <cstdlib>
#include <string>
#include <qlib/LExceptions.hpp>
#include <memory>
#include "gfx/AbstractColor.hpp"
#include "gfx/ColCompiler.hpp"
#include "qsys/Scene.hpp"
#include "qsys/SceneManager.hpp"

using gfx::AbstractColor;
using gfx::ColCompiler;

namespace {

// Each channel of the device colour, within one step: the conversion is
// done by the colour management library and may round differently.
::testing::AssertionResult devColorIs(const AbstractColor &col, qlib::uid_t ctx,
                                      unsigned int want)
{
    const unsigned int got = col.getDevCode(ctx) & 0xFFFFFF;
    for (int shift = 0; shift <= 16; shift += 8) {
        const int g = (got >> shift) & 0xFF;
        const int w = (want >> shift) & 0xFF;
        if (std::abs(g - w) > 1)
            return ::testing::AssertionFailure()
                   << std::hex << "device colour " << got << ", expected " << want;
    }
    return ::testing::AssertionSuccess();
}

}  // namespace

TEST(ColorProof, CmykProfileGivesDeviceColoursAndGamut)
{
    qsys::SceneManager *pSM = qsys::SceneManager::getInstance();
    qsys::ScenePtr pScene = pSM->createScene();
    const qlib::uid_t ctx = pScene->getUID();
    pScene->setPropBool("use_colproof", true);
    // The profile is looked up in the directory the default style names
    // relative to the configuration file. Where that lookup does not reach
    // the build tree's copy, there is nothing to proof with.
    try {
        pScene->setIccFileName("GenericCMYK.icm");
    }
    catch (const qlib::LException &e) {
        const std::string why = e.getMsg().c_str();
        pSM->destroyScene(ctx);
        GTEST_SKIP() << "colour profile not available: " << why;
    }

    std::unique_ptr<AbstractColor> pWhite(ColCompiler::compileS("#FFF"));
    std::unique_ptr<AbstractColor> pGray(ColCompiler::compileS("#777"));
    std::unique_ptr<AbstractColor> pBlue(ColCompiler::compileS("#00F"));
    std::unique_ptr<AbstractColor> pMagenta(ColCompiler::compileS("#F0F"));

    if ((pBlue->getDevCode(ctx) & 0xFFFFFF) == 0x0000FF) {
        pSM->destroyScene(ctx);
        GTEST_SKIP() << "this build has no colour management: no device colours";
    }

    // paper white and a mid gray can be printed
    EXPECT_TRUE(devColorIs(*pWhite, ctx, 0xF2F3FA));
    EXPECT_TRUE(pWhite->isInGamut(ctx));
    EXPECT_TRUE(devColorIs(*pGray, ctx, 0x767578));
    EXPECT_TRUE(pGray->isInGamut(ctx));
    // saturated blue and magenta cannot
    EXPECT_TRUE(devColorIs(*pBlue, ctx, 0x345BA0));
    EXPECT_FALSE(pBlue->isInGamut(ctx));
    EXPECT_TRUE(devColorIs(*pMagenta, ctx, 0xB469A4));
    EXPECT_FALSE(pMagenta->isInGamut(ctx));

    pSM->destroyScene(ctx);
}

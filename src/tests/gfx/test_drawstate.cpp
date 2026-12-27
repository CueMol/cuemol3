// The wire form of gfx::RenderState. The WebGL peer decodes these bits
// (tritium/react-gui/src/renderer/worker/server/gfx/glState.ts), so a change
// here without the same change there draws with the wrong state.

#include <common.h>

#include <gtest/gtest.h>

#include <gfx/RenderState.hpp>

using gfx::RenderState;

TEST(RenderStateTest, PackLayout)
{
    // The state a context starts in; glState.ts INITIAL_RENDER_STATE.
    EXPECT_EQ(RenderState().pack(), 0x59u);

    const RenderState zero =
        RenderState().withBlend(false).withDepthTest(false).withDepthWrite(false).withFrontCCW(false);
    EXPECT_EQ(zero.pack(), 0u);
    EXPECT_EQ(zero.withBlend(true).pack(), 1u << 0);
    EXPECT_EQ(zero.withBlendMode(RenderState::BLEND_INVERT).pack(), 3u << 1);
    EXPECT_EQ(zero.withDepthTest(true).pack(), 1u << 3);
    EXPECT_EQ(zero.withDepthWrite(true).pack(), 1u << 4);
    EXPECT_EQ(zero.withCull(true).pack(), 1u << 5);
    EXPECT_EQ(zero.withFrontCCW(true).pack(), 1u << 6);
    EXPECT_EQ(zero.withStencil(RenderState::STENCIL_COUNT_WINDING).pack(), 3u << 7);
}

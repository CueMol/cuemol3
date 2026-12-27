// -*-Mode: C++;-*-
//
//  The fixed-function state of a draw, as one value
//
//  This header is included (through DisplayContext.hpp) by code compiled
//  without C++17: keep it to C++11.
//

#ifndef GFX_RENDER_STATE_HPP_INCLUDED
#define GFX_RENDER_STATE_HPP_INCLUDED

namespace gfx {

/// Named RenderState, not DrawState: winuser.h defines DrawState as a macro
/// (DrawStateA / DrawStateW), which renames the type in every file that
/// includes windows.h first and so breaks the link on Windows.
///
/// How the draws that follow are blended, depth tested, culled and counted
/// in the stencil. A context is given the whole value at once
/// (DisplayContext::setRenderState); a backend that builds a pipeline per state
/// (WebGPU) uses it as part of the pipeline's key, and the OpenGL backends
/// apply what differs from the state they last applied.
struct RenderState
{
    /// The blend function. It is kept while blending is off, as in OpenGL.
    enum BlendMode {
        /// colour and alpha: SRC_ALPHA, ONE_MINUS_SRC_ALPHA
        BLEND_OVER = 0,
        /// ONE, ONE (the temporal jitter accumulation)
        BLEND_ADD = 1,
        /// colour SRC_ALPHA, ONE_MINUS_SRC_ALPHA; alpha ONE,
        /// ONE_MINUS_SRC_ALPHA: the source alpha weighs the colour and adds
        /// to the coverage of the background
        BLEND_VEIL = 2,
        /// the colour inverts the destination (the centre mark)
        BLEND_INVERT = 3,
    };

    /// The stencil stage of the slab cap of a section (ClipCapPrim).
    enum Stencil {
        /// no stencil test
        STENCIL_OFF = 0,
        /// write the stencil only (no colour): invert one bit per fragment
        STENCIL_COUNT = 1,
        /// draw where the stencil is not 0
        STENCIL_PAINT = 2,
        /// as STENCIL_COUNT, but count the winding: a front face adds 1 and
        /// a back face subtracts 1 (wrapping), so overlapping closed parts
        /// with outward faces make one solid
        STENCIL_COUNT_WINDING = 3,
    };

    bool blend;
    BlendMode blendMode;
    bool depthTest;
    bool depthWrite;
    bool cull;
    bool frontCCW;
    Stencil stencil;

    /// The state a context starts in.
    RenderState()
        : blend(true),
          blendMode(BLEND_OVER),
          depthTest(true),
          depthWrite(true),
          cull(false),
          frontCCW(true),
          stencil(STENCIL_OFF)
    {
    }

    RenderState withBlend(bool b) const
    {
        RenderState s(*this);
        s.blend = b;
        return s;
    }
    RenderState withBlendMode(BlendMode m) const
    {
        RenderState s(*this);
        s.blendMode = m;
        return s;
    }
    RenderState withDepthTest(bool b) const
    {
        RenderState s(*this);
        s.depthTest = b;
        return s;
    }
    RenderState withDepthWrite(bool b) const
    {
        RenderState s(*this);
        s.depthWrite = b;
        return s;
    }
    RenderState withCull(bool b) const
    {
        RenderState s(*this);
        s.cull = b;
        return s;
    }
    RenderState withFrontCCW(bool b) const
    {
        RenderState s(*this);
        s.frontCCW = b;
        return s;
    }
    RenderState withStencil(Stencil st) const
    {
        RenderState s(*this);
        s.stencil = st;
        return s;
    }

    /// The value in 9 bits; the wire form given to the WebGL peer (decoded
    /// in glState.ts):
    ///   bit 0 blend, bits 1-2 blendMode, bit 3 depthTest, bit 4 depthWrite,
    ///   bit 5 cull, bit 6 frontCCW, bits 7-8 stencil
    unsigned int pack() const
    {
        return (blend ? 1u : 0u) | (static_cast<unsigned int>(blendMode) << 1) |
               (depthTest ? 1u << 3 : 0u) | (depthWrite ? 1u << 4 : 0u) | (cull ? 1u << 5 : 0u) |
               (frontCCW ? 1u << 6 : 0u) | (static_cast<unsigned int>(stencil) << 7);
    }

    bool operator==(const RenderState &o) const
    {
        return pack() == o.pack();
    }
    bool operator!=(const RenderState &o) const
    {
        return pack() != o.pack();
    }
};

}  // namespace gfx

#endif

// -*-Mode: C++;-*-
//
//  Off-screen render target (framebuffer object) abstraction
//

#pragma once

#include "gfx.hpp"

#include <qlib/LTypes.hpp>

#include <cstddef>

namespace gfx {

/// Attachment configuration flags for RenderTarget (bitmask).
enum RTFlags
{
    /// 8-bit RGBA color attachment 0.
    RT_COLOR_RGBA8 = 0x01,
    /// Sampleable depth texture attachment (DEPTH_COMPONENT24).
    RT_DEPTH_TEX = 0x02,
    /// Use NEAREST (point) filtering for the color attachment instead of
    /// LINEAR. Required for targets holding packed data (e.g. AO + packed
    /// edges) that must not be interpolated.
    RT_COLOR_NEAREST = 0x04,
    /// MRT normal color attachment 1 (RGBA16F). Used by the GTAO pass for
    /// geometry normals. RGBA (not RGB) because RGB16F is not a guaranteed
    /// color-renderable format and is mishandled by some drivers (Apple GL).
    RT_NORMAL_RGBA16F = 0x08,
    /// Make color attachment 0 RGBA16F (float) instead of RGBA8. Used by the
    /// temporal-jitter accumulation target to avoid 8-bit banding when summing
    /// many samples.
    RT_COLOR_RGBA16F = 0x10,
    /// Make color attachment 0 an unsigned-integer RGBA32UI texture (always
    /// NEAREST; a pass clears it to (0,0,0,0) whatever its clear value). Used by
    /// the GPU ID-buffer pick pass; read back with requestReadColorUInt().
    RT_COLOR_RGBA32UI = 0x20,
    /// MRT material color attachment 2 (RGBA8, NEAREST): the material of each
    /// pixel's lit colour, for the Fast GI composite (fog_inc.glsl
    /// encodeMaterial). Only together with RT_NORMAL_RGBA16F.
    RT_MATERIAL_RGBA8 = 0x40,
};

/// Conventional texture-unit assignments shared by post-processing passes.
enum RTTexUnit
{
    RT_TU_COLOR = 0,
    RT_TU_DEPTH = 1,
    RT_TU_NORMAL = 2,
    RT_TU_NOISE = 3,
    /// SMAA lookup textures (blending-weight pass).
    RT_TU_SMAA_AREA = 4,
    RT_TU_SMAA_SEARCH = 5,
};

/// Backend-independent off-screen render target (color + depth, optional
/// MRT normal). Created via DisplayContext::createRenderTarget; the scene is
/// rendered into it by a pass (RenderPass.hpp), and its attachments are exposed to
/// shaders as textures (bindDepthTex) or read back to the CPU (readColor).
class GFX_API RenderTarget
{
public:
    virtual ~RenderTarget() {}

    /// Re-allocate all attachments to the given size. No-op if unchanged.
    virtual void resize(int w, int h) = 0;

    /// Bind color attachment idx as a sampler texture on the given texunit.
    virtual void bindColorTex(int idx, int texUnit) = 0;

    /// Bind the depth attachment as a sampler texture on the given texunit.
    virtual void bindDepthTex(int texUnit) = 0;

    /// Unbind sampler textures bound by bindColorTex / bindDepthTex.
    virtual void unbindTextures() = 0;

    /// Ask for a sub-rectangle of an 8-bit color attachment, as it is at
    /// this call. Coordinates are in framebuffer space (bottom-left origin).
    /// Returns a ticket (> 0) to take the pixels with, or 0 if they cannot
    /// be read back. In two steps for the same reason as
    /// requestReadColorUInt().
    virtual int requestReadColor(int /*idx*/, int /*x*/, int /*y*/, int /*w*/, int /*h*/)
    {
        return 0;
    }

    /// Take the pixels asked for with requestReadColor(): rows from the
    /// bottom, tightly packed (no row padding), ncomp bytes a pixel (3 = RGB,
    /// 4 = RGBA). Returns false when they have not arrived yet or the ticket
    /// is not known; a ticket can be taken once.
    virtual bool takeReadColor(int /*ticket*/, int /*ncomp*/, void * /*pbuf*/)
    {
        return false;
    }

    /// Ask for a sub-rectangle of an unsigned-integer color attachment
    /// (RT_COLOR_RGBA32UI), as it is at this call. Returns a ticket (> 0) to
    /// take the texels with, or 0 if the backend cannot read it back.
    /// Reading back is in two steps because a backend may only be able to
    /// deliver the texels later (WebGPU), and not while its caller is still
    /// running: ask, return to the event loop if need be, then take.
    virtual int requestReadColorUInt(int /*idx*/, int /*x*/, int /*y*/, int /*w*/, int /*h*/)
    {
        return 0;
    }

    /// Take the texels asked for with requestReadColorUInt(): tightly packed
    /// RGBA uint32 (4 per pixel, bottom-left origin). Returns false when
    /// they have not arrived yet or the ticket is not known; a ticket can
    /// be taken once. The OpenGL backends have them at once.
    virtual bool takeReadColorUInt(int /*ticket*/, qlib::quint32 * /*pbuf*/)
    {
        return false;
    }

    /// For the backends: RGBA pixels as takeReadColor() gives them out.
    static void packPixels(const qlib::quint8 *rgba, size_t npix, int ncomp, void *pbuf)
    {
        qlib::quint8 *dst = static_cast<qlib::quint8 *>(pbuf);
        if (ncomp == 4) {
            for (size_t i = 0; i < npix * 4; ++i) dst[i] = rgba[i];
            return;
        }
        for (size_t i = 0; i < npix; ++i) {
            dst[i * 3 + 0] = rgba[i * 4 + 0];
            dst[i * 3 + 1] = rgba[i * 4 + 1];
            dst[i * 3 + 2] = rgba[i * 4 + 2];
        }
    }

    /// True if an MRT normal attachment was allocated.
    virtual bool hasNormal() const = 0;

    /// True if an MRT material attachment (RT_MATERIAL_RGBA8) was allocated.
    virtual bool hasMaterial() const { return false; }

    virtual int getWidth() const = 0;
    virtual int getHeight() const = 0;
};

}  // namespace gfx

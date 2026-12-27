// -*-Mode: C++;-*-
//
//  OpenGL off-screen render target (framebuffer object)
//

#pragma once

#include "sysdep.hpp"

#include <gfx/RenderTarget.hpp>
#include <qlib/LTypes.hpp>

#include <map>
#include <vector>

namespace gfx {
class DisplayContext;
struct PassDesc;
}

namespace sysdep {

/// OpenGL (core profile) implementation of gfx::RenderTarget.
/// Owns a framebuffer object with a color texture (RGBA8), a depth texture
/// (DEPTH_COMPONENT24, sampleable) and an optional MRT normal texture (RGB16F).
class OcRenderTarget : public gfx::RenderTarget
{
private:
    /// Parent view ID (for context lookup at destruction).
    qlib::uid_t m_nViewID;

    quint32 m_nFBO;
    quint32 m_nColorTex;
    quint32 m_nDepthTex;
    quint32 m_nNormalTex;
    quint32 m_nMaterialTex;

    int m_nWidth;
    int m_nHeight;
    int m_nFlags;

    /// Texels read for requestReadColorUInt() and not taken yet, by ticket.
    std::map<int, std::vector<quint32>> m_readbacks;
    /// RGBA pixels read for requestReadColor() and not taken yet, by ticket.
    std::map<int, std::vector<quint8>> m_colorReadbacks;
    int m_nLastTicket = 0;

public:
    OcRenderTarget();
    ~OcRenderTarget() override;

    /// Allocate the FBO and attachments. Records the parent view ID for
    /// cleanup. Returns false if the framebuffer is incomplete.
    bool init(gfx::DisplayContext *pdc, int w, int h, int flags);

    /// For OcDisplayContext's passes: the start of a pass on this target, its
    /// end (back to the window's framebuffer), and the depth copy into another
    /// target.
    void beginPass(const gfx::PassDesc &desc);
    void endPass();
    void copyDepthTo(OcRenderTarget *pDst);

    void resize(int w, int h) override;
    void bindColorTex(int idx, int texUnit) override;
    void bindDepthTex(int texUnit) override;
    void unbindTextures() override;
    int requestReadColor(int idx, int x, int y, int w, int h) override;
    bool takeReadColor(int ticket, int ncomp, void *pbuf) override;

    int requestReadColorUInt(int idx, int x, int y, int w, int h) override;
    bool takeReadColorUInt(int ticket, quint32 *pbuf) override;

    /// True if color attachment 0 is an unsigned-integer texture.
    bool isIntegerColor() const
    {
        return (m_nFlags & gfx::RT_COLOR_RGBA32UI) != 0;
    }

    bool hasMaterial() const override { return m_nMaterialTex != 0; }
    bool hasNormal() const override
    {
        return (m_nFlags & gfx::RT_NORMAL_RGBA16F) != 0;
    }
    int getWidth() const override
    {
        return m_nWidth;
    }
    int getHeight() const override
    {
        return m_nHeight;
    }

private:
    /// Clear what the pass asks for (the target is bound).
    void clear(const gfx::PassDesc &desc);

    /// (Re-)allocate attachment textures at the given size.
    void allocAttachments(int w, int h);
};

}  // namespace sysdep

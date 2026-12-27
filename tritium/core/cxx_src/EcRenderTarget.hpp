// -*-Mode: C++;-*-
//
// React/WebGL off-screen render target (framebuffer object)
//

#pragma once

#include "ElecGfxPeer.hpp"
#include <napi.h>

#include <gfx/RenderTarget.hpp>
#include <qlib/LString.hpp>
#include <qlib/LTypes.hpp>

namespace gfx {
class DisplayContext;
}

namespace node_jsbr {

class ElecView;

/// WebGL implementation of gfx::RenderTarget. Forwards all operations to the
/// JS-side GfxManager peer (createFramebuffer / bindFBOTexture / readPixels
/// ...). Mirrors the OpenGL OcRenderTarget so the portable off-screen view and
/// image exporter work unchanged on the WebGL backend.
class EcRenderTarget : public gfx::RenderTarget
{
private:
    qlib::uid_t m_nViewID;

    /// The peer the resource was made on, and is returned to.
    ElecGfxPeerPtr m_pPeer;
    qlib::LString m_fboName;
    int m_nWidth;
    int m_nHeight;
    int m_nFlags;

public:
    EcRenderTarget();
    virtual ~EcRenderTarget();

    /// Allocate the FBO via the peer. Returns false if creation failed.
    bool init(gfx::DisplayContext *pdc, int w, int h, int flags);

    /// The name the peer knows the target by (the target is there to use).
    const qlib::LString &getPeerName();

    void resize(int w, int h) override;
    void bindColorTex(int idx, int texUnit) override;
    void bindDepthTex(int texUnit) override;
    void unbindTextures() override;
    int requestReadColor(int idx, int x, int y, int w, int h) override;
    bool takeReadColor(int ticket, int ncomp, void *pbuf) override;

    int requestReadColorUInt(int idx, int x, int y, int w, int h) override;
    bool takeReadColorUInt(int ticket, quint32 *pbuf) override;

    bool hasMaterial() const override
    {
        return (m_nFlags & gfx::RT_MATERIAL_RGBA8) != 0 && hasNormal();
    }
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
    /// Resolve the owning ElecView (and its peer) by view id. May be null.
    ElecGfxPeer *getView() const;

    bool makeOnPeer(ElecGfxPeer *pView);
    ElecGfxPeer *usable();

    /// The peer's device count the target was made at (ElecGfxPeer::epoch()).
    int m_nEpoch = -1;
};

}  // namespace node_jsbr

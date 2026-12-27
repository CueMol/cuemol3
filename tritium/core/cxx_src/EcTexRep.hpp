#pragma once

#include "ElecGfxPeer.hpp"
#include <napi.h>

#include <gfx/PixelBuffer.hpp>
#include <qlib/LTypes.hpp>

namespace gfx {
class DisplayContext;
}

namespace node_jsbr {

class ElecView;

class EcTexRep : public gfx::PixRep
{
public:
    qlib::uid_t m_nViewID;

    /// The peer the resource was made on, and is returned to.
    ElecGfxPeerPtr m_pPeer;
    quint32 m_nBufID;
    qlib::LString m_texName;
    Napi::ObjectReference m_pixBufRef;
    int m_nWidth = 0, m_nHeight = 0;
    /// The peer's device count the texture was made at (ElecGfxPeer::epoch()).
    int m_nEpoch = -1;

    EcTexRep() : m_nViewID(0), m_nBufID(0) {}
    virtual ~EcTexRep();

    void create(gfx::DisplayContext *pdc, const gfx::PixelBuffer &pixbuf);

    void bind(int texUnit) override;
    void unbind() override;

private:
    void deleteTexture(ElecGfxPeer *pView);
    void makeOnPeer(ElecGfxPeer *pView);
};

}  // namespace node_jsbr

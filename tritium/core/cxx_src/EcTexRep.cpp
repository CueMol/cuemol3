// -*-Mode: C++;-*-
//
// React/WebGL texture representation for pixel buffer drawing
//

#include <common.h>

#include "EcTexRep.hpp"
#include "ElecView.hpp"
#include <gfx/DisplayContext.hpp>
#include <qsys/SceneManager.hpp>

namespace node_jsbr {

void EcTexRep::create(gfx::DisplayContext *pdc, const gfx::PixelBuffer &pixbuf)
{
    auto pView = dynamic_cast<ElecView *>(pdc->getTargetView());
    if (pView == nullptr) {
        MB_THROW(qlib::RuntimeException, "target view is not set or not ElecView");
        return;
    }
    m_nViewID = pView->getUID();
    m_pPeer = pView->getPeer();
    m_texName = qlib::LString::format("tex_%p", this);

    const int width = pixbuf.getWidth();
    const int height = pixbuf.getHeight();
    const size_t data_size = pixbuf.size();

    auto peer = pView->getPeerObj();
    auto env = peer.Env();

    try {
        Napi::Object pix_buf = createBuffer(env, pixbuf.data(), data_size);
        m_pixBufRef = Napi::Persistent(pix_buf);
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("create pixel buffer failed: %s", e.Message().c_str()));
        return;
    }

    m_nWidth = width;
    m_nHeight = height;
    makeOnPeer(pView->getPeer().get());
}

void EcTexRep::makeOnPeer(ElecGfxPeer *pView)
{
    auto peer = pView->getPeerObj();
    auto env = peer.Env();
    m_nEpoch = pView->epoch();

    auto method = pView->peerFn(PeerFn::createTexture);
    bool result = false;
    try {
        auto rval = method.Call(
            peer,
            {Napi::String::New(env, m_texName), Napi::Number::New(env, m_nWidth),
             Napi::Number::New(env, m_nHeight), m_pixBufRef.Value()});
        result = rval.As<Napi::Boolean>().Value();
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("createTexture failed: %s", e.Message().c_str()));
        return;
    }

    if (!result) {
        MB_THROW(qlib::RuntimeException, "createTexture failed");
    }
}

EcTexRep::~EcTexRep()
{
    MB_DPRINTLN("EcTexRep::~EcTexRep view=%d, tex=%s", (int)m_nViewID, m_texName.c_str());

    ElecGfxPeer *pEView = ElecGfxPeer::live(m_pPeer);
    if (pEView != nullptr && m_nEpoch == pEView->epoch()) {
        deleteTexture(pEView);
    }
}

void EcTexRep::deleteTexture(ElecGfxPeer *pView)
{
    auto peer = pView->getPeerObj();
    auto env = peer.Env();

    auto method = pView->peerFn(PeerFn::deleteTexture);
    bool result = false;
    try {
        auto rval = method.Call(peer, {Napi::String::New(env, m_texName)});
        result = rval.As<Napi::Boolean>().Value();
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("deleteTexture failed: %s", e.Message().c_str()));
        return;
    }

    if (!result) {
        MB_THROW(qlib::RuntimeException, "deleteTexture failed");
    }
}

void EcTexRep::bind(int texUnit)
{
    ElecGfxPeer *pEView = ElecGfxPeer::live(m_pPeer);
    if (pEView == nullptr) return;
    if (m_nEpoch != pEView->epoch()) makeOnPeer(pEView);

    auto peer = pEView->getPeerObj();
    auto env = peer.Env();

    auto method = pEView->peerFn(PeerFn::bindTexture);
    try {
        method.Call(peer,
                    {Napi::String::New(env, m_texName), Napi::Number::New(env, texUnit)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("bindTexture failed: %s", e.Message().c_str()));
    }
}

void EcTexRep::unbind()
{
    ElecGfxPeer *pEView = ElecGfxPeer::live(m_pPeer);
    if (pEView == nullptr) return;

    auto peer = pEView->getPeerObj();
    auto env = peer.Env();

    auto method = pEView->peerFn(PeerFn::unbindTexture);
    try {
        method.Call(peer, {});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("unbindTexture failed: %s", e.Message().c_str()));
    }
}

}  // namespace node_jsbr

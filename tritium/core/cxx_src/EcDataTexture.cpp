// -*-Mode: C++;-*-
//
// React/WebGL immutable data texture implementation.
//

#include <common.h>

#include "EcDataTexture.hpp"
#include "ElecView.hpp"
#include <gfx/DisplayContext.hpp>
#include <qsys/SceneManager.hpp>

namespace node_jsbr {

bool EcDataTexture::create(gfx::DisplayContext *pdc, int w, int h, int ncomp,
                           bool linear, const void *data)
{
    auto pView = dynamic_cast<ElecView *>(pdc->getTargetView());
    if (pView == nullptr) {
        MB_THROW(qlib::RuntimeException, "target view is not set or not ElecView");
        return false;
    }
    m_nViewID = pView->getUID();
    m_pPeer = pView->getPeer();
    m_texName = qlib::LString::format("datatex_%p", this);
    m_nWidth = w;
    m_nHeight = h;

    m_nComp = ncomp;
    m_bLinear = linear;

    const size_t data_size = size_t(w) * size_t(h) * size_t(ncomp);
    try {
        // Kept for the texture's lifetime: the peer makes the texture from
        // it again after it has lost its device.
        Napi::Object buf = createBuffer(pView->getPeerObj().Env(), data, data_size);
        m_bytesRef = Napi::Persistent(buf);
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcDataTexture::create failed: %s", e.Message().c_str()));
        return false;
    }
    return makeOnPeer(pView->getPeer().get());
}

bool EcDataTexture::makeOnPeer(ElecGfxPeer *pView)
{
    auto peer = pView->getPeerObj();
    auto env = peer.Env();
    m_nEpoch = pView->epoch();

    bool result = false;
    try {
        auto method = pView->peerFn(PeerFn::createDataTexture);
        auto rval = method.Call(
            peer,
            {Napi::String::New(env, m_texName), Napi::Number::New(env, m_nWidth),
             Napi::Number::New(env, m_nHeight), Napi::Number::New(env, m_nComp),
             Napi::Boolean::New(env, m_bLinear), m_bytesRef.Value()});
        result = rval.As<Napi::Boolean>().Value();
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcDataTexture::create failed: %s", e.Message().c_str()));
        return false;
    }

    MB_DPRINTLN("EcDataTexture::create name=%s (%dx%d ncomp=%d linear=%d) %s",
                m_texName.c_str(), m_nWidth, m_nHeight, m_nComp, int(m_bLinear), result ? "OK" : "FAIL");
    return result;
}

EcDataTexture::~EcDataTexture()
{
    ElecGfxPeer *pEView = ElecGfxPeer::live(m_pPeer);
    if (pEView == nullptr || m_nEpoch != pEView->epoch()) return;

    auto peer = pEView->getPeerObj();
    auto env = peer.Env();

    auto method = pEView->peerFn(PeerFn::deleteTexture);
    try {
        method.Call(peer, {Napi::String::New(env, m_texName)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcDataTexture> deleteTexture failed: %s", e.Message().c_str()));
    }
}

void EcDataTexture::bind(int texUnit)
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
        ElecView::reportPeerError(LString::format("EcDataTexture::bind> bindTexture failed: %s", e.Message().c_str()));
    }
}

void EcDataTexture::unbind()
{
    ElecGfxPeer *pEView = ElecGfxPeer::live(m_pPeer);
    if (pEView == nullptr) return;

    auto peer = pEView->getPeerObj();
    auto env = peer.Env();

    auto method = pEView->peerFn(PeerFn::unbindTexture);
    try {
        method.Call(peer, {});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcDataTexture::unbind> unbindTexture failed: %s", e.Message().c_str()));
    }
}

}  // namespace node_jsbr

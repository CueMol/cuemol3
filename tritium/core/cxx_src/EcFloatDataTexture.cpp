// -*-Mode: C++;-*-
//
// React/WebGL mutable float data texture implementation.
//

#include <common.h>

#include "EcFloatDataTexture.hpp"
#include "ElecView.hpp"
#include <gfx/DisplayContext.hpp>
#include <qsys/SceneManager.hpp>

namespace node_jsbr {

bool EcFloatDataTexture::create(int w, int h, int ncomp)
{
    if (m_pdc == nullptr) return false;

    auto pView = dynamic_cast<ElecView *>(m_pdc->getTargetView());
    if (pView == nullptr) {
        MB_THROW(qlib::RuntimeException, "target view is not set or not ElecView");
        return false;
    }
    m_nViewID = pView->getUID();
    m_pPeer = pView->getPeer();
    m_texName = qlib::LString::format("fdatatex_%p", this);
    m_nWidth = w;
    m_nHeight = h;
    m_nComp = ncomp;

    if (!makeOnPeer(pView->getPeer().get())) return false;

    try {
        // Zero-filled by V8, so the padding texels past the last atom
        // stay defined without the caller writing them.
        auto env = pView->getPeerObj().Env();
        const size_t data_size = size_t(w) * size_t(h) * size_t(ncomp) * sizeof(float);
        Napi::ArrayBuffer ab = Napi::ArrayBuffer::New(env, data_size);
        m_stagingRef = Napi::Persistent(ab.As<Napi::Object>());
        m_pStaging = ab.Data();
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcFloatDataTexture::create failed: %s", e.Message().c_str()));
        return false;
    }
    return true;
}

bool EcFloatDataTexture::makeOnPeer(ElecGfxPeer *pView)
{
    auto peer = pView->getPeerObj();
    auto env = peer.Env();
    m_nEpoch = pView->epoch();

    bool result = false;
    try {
        auto method = pView->peerFn(PeerFn::createFloatDataTexture);
        auto rval = method.Call(
            peer,
            {Napi::String::New(env, m_texName), Napi::Number::New(env, m_nWidth),
             Napi::Number::New(env, m_nHeight), Napi::Number::New(env, m_nComp)});
        result = rval.As<Napi::Boolean>().Value();
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcFloatDataTexture::create failed: %s", e.Message().c_str()));
        return false;
    }

    MB_DPRINTLN("EcFloatDataTexture::create name=%s (%dx%d ncomp=%d) %s",
                m_texName.c_str(), m_nWidth, m_nHeight, m_nComp, result ? "OK" : "FAIL");
    return result;
}

void EcFloatDataTexture::update(const void *data)
{
    if (m_pStaging == nullptr) return;
    if (data != m_pStaging) {
        memcpy(m_pStaging, data,
               size_t(m_nWidth) * size_t(m_nHeight) * size_t(m_nComp) * sizeof(float));
    }
    upload();
}

void EcFloatDataTexture::updateFromStaging()
{
    if (m_pStaging == nullptr) return;
    upload();
}

void EcFloatDataTexture::upload()
{
    ElecGfxPeer *pEView = ElecGfxPeer::live(m_pPeer);
    if (pEView == nullptr) return;
    if (m_nEpoch != pEView->epoch() && !makeOnPeer(pEView)) return;

    auto peer = pEView->getPeerObj();
    auto env = peer.Env();

    try {
        // updateFloatDataTexture copies into the GL texture synchronously
        // during the call, so the same buffer can be refilled for the next one.
        auto method = pEView->peerFn(PeerFn::updateFloatDataTexture);
        method.Call(peer, {Napi::String::New(env, m_texName), m_stagingRef.Value()});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcFloatDataTexture::update failed: %s", e.Message().c_str()));
    }
}

EcFloatDataTexture::~EcFloatDataTexture()
{
    ElecGfxPeer *pEView = ElecGfxPeer::live(m_pPeer);
    if (pEView == nullptr || m_nEpoch != pEView->epoch()) return;

    auto peer = pEView->getPeerObj();
    auto env = peer.Env();

    auto method = pEView->peerFn(PeerFn::deleteTexture);
    try {
        method.Call(peer, {Napi::String::New(env, m_texName)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcFloatDataTexture> deleteTexture failed: %s", e.Message().c_str()));
    }
}

void EcFloatDataTexture::bind(int texUnit)
{
    ElecGfxPeer *pEView = ElecGfxPeer::live(m_pPeer);
    if (pEView == nullptr) return;
    // The peer has a new device: the texture is made again and gets the
    // coordinates the staging buffer holds (the owner sends them only when
    // they change).
    if (m_nEpoch != pEView->epoch() && m_pStaging != nullptr) upload();

    auto peer = pEView->getPeerObj();
    auto env = peer.Env();

    auto method = pEView->peerFn(PeerFn::bindTexture);
    try {
        method.Call(peer,
                    {Napi::String::New(env, m_texName), Napi::Number::New(env, texUnit)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcFloatDataTexture::bind> bindTexture failed: %s", e.Message().c_str()));
    }
}

void EcFloatDataTexture::unbind()
{
    ElecGfxPeer *pEView = ElecGfxPeer::live(m_pPeer);
    if (pEView == nullptr) return;

    auto peer = pEView->getPeerObj();
    auto env = peer.Env();

    auto method = pEView->peerFn(PeerFn::unbindTexture);
    try {
        method.Call(peer, {});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcFloatDataTexture::unbind> unbindTexture failed: %s", e.Message().c_str()));
    }
}

}  // namespace node_jsbr

// -*-Mode: C++;-*-
//
// React/WebGL off-screen render target (framebuffer object)
//

#include <common.h>

#include "EcRenderTarget.hpp"
#include "ElecView.hpp"

#include <gfx/DisplayContext.hpp>
#include <qlib/ObjectManager.hpp>
#include <qsys/SceneManager.hpp>

#include <cstring>

namespace node_jsbr {

EcRenderTarget::EcRenderTarget()
    : m_nViewID(0), m_nWidth(0), m_nHeight(0), m_nFlags(0)
{
}

/**
 * The owning view, or null once it is gone.
 *
 * A raw lookup on purpose: this runs from destructors, and a view being
 * destroyed is still registered by id until ~View. A strong ViewPtr taken
 * then would bump a refcount already at zero and re-enter ~GUIView on
 * release. The raw pointer is only ever used synchronously here, while the
 * object -- dying or not -- is still allocated.
 */
ElecGfxPeer *EcRenderTarget::getView() const
{
    return ElecGfxPeer::live(m_pPeer);
}

bool EcRenderTarget::init(gfx::DisplayContext *pdc, int w, int h, int flags)
{
    auto pView = dynamic_cast<ElecView *>(pdc->getTargetView());
    if (pView == nullptr) {
        MB_THROW(qlib::RuntimeException, "target view is not set or not ElecView");
        return false;
    }
    m_nViewID = pView->getUID();
    m_pPeer = pView->getPeer();
    m_fboName = qlib::LString::format("fbo_%p", this);
    m_nWidth = w;
    m_nHeight = h;
    m_nFlags = flags;

    auto peer = pView->getPeerObj();
    auto env = peer.Env();
    auto method = pView->peerFn(PeerFn::createFramebuffer);
    bool result = false;
    try {
        auto rval = method.Call(
            peer, {Napi::String::New(env, m_fboName.c_str()),
                   Napi::Number::New(env, w), Napi::Number::New(env, h),
                   Napi::Number::New(env, flags)});
        result = rval.As<Napi::Boolean>().Value();
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("createFramebuffer failed: %s", e.Message().c_str()));
        return false;
    }
    return result;
}

EcRenderTarget::~EcRenderTarget()
{
    auto pView = getView();
    if (pView == nullptr) {
        MB_DPRINTLN("EcRenderTarget> unknown parent view (%d), fbo %s not deleted",
                    (int)m_nViewID, m_fboName.c_str());
        return;
    }
    auto peer = pView->getPeerObj();
    auto env = peer.Env();
    try {
        pView->peerFn(PeerFn::deleteFramebuffer)
            .Call(peer, {Napi::String::New(env, m_fboName.c_str())});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("deleteFramebuffer failed: %s", e.Message().c_str()));
    }
}

void EcRenderTarget::resize(int w, int h)
{
    if (w == m_nWidth && h == m_nHeight) return;
    auto pView = getView();
    if (pView == nullptr) return;
    auto peer = pView->getPeerObj();
    auto env = peer.Env();
    try {
        pView->peerFn(PeerFn::deleteFramebuffer)
            .Call(peer, {Napi::String::New(env, m_fboName.c_str())});
        pView->peerFn(PeerFn::createFramebuffer)
            .Call(peer, {Napi::String::New(env, m_fboName.c_str()),
                         Napi::Number::New(env, w), Napi::Number::New(env, h),
                         Napi::Number::New(env, m_nFlags)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("resize framebuffer failed: %s", e.Message().c_str()));
    }
    m_nWidth = w;
    m_nHeight = h;
}

void EcRenderTarget::bindColorTex(int idx, int texUnit)
{
    auto pView = getView();
    if (pView == nullptr) return;
    // idx 1 selects the MRT normal attachment, idx 2 the material one (when
    // present), idx 0 the color attachment -- mirrors
    // OcRenderTarget::bindColorTex.
    const char *which = (idx == 1 && hasNormal())     ? "normal"
                        : (idx == 2 && hasMaterial()) ? "material"
                                                      : "color";
    auto peer = pView->getPeerObj();
    auto env = peer.Env();
    try {
        pView->peerFn(PeerFn::bindFBOTexture)
            .Call(peer, {Napi::String::New(env, m_fboName.c_str()),
                         Napi::String::New(env, which),
                         Napi::Number::New(env, texUnit)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("bindFBOTexture(%s) failed: %s", which, e.Message().c_str()));
    }
}

void EcRenderTarget::bindDepthTex(int texUnit)
{
    auto pView = getView();
    if (pView == nullptr) return;
    auto peer = pView->getPeerObj();
    auto env = peer.Env();
    try {
        pView->peerFn(PeerFn::bindFBOTexture)
            .Call(peer, {Napi::String::New(env, m_fboName.c_str()),
                         Napi::String::New(env, "depth"),
                         Napi::Number::New(env, texUnit)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("bindFBOTexture(depth) failed: %s", e.Message().c_str()));
    }
}

void EcRenderTarget::unbindTextures()
{
    auto pView = getView();
    if (pView == nullptr) return;
    auto peer = pView->getPeerObj();
    try {
        pView->peerFn(PeerFn::unbindTexture).Call(peer, {});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("unbindTexture failed: %s", e.Message().c_str()));
    }
}

int EcRenderTarget::requestReadColor(int idx, int x, int y, int w, int h)
{
    if (idx != 0) return 0;
    auto pView = getView();
    if (pView == nullptr) return 0;
    auto peer = pView->getPeerObj();
    auto env = peer.Env();
    try {
        Napi::Value rval =
            pView->peerFn(PeerFn::requestReadPixels)
                .Call(peer, {Napi::String::New(env, m_fboName.c_str()),
                             Napi::Number::New(env, x), Napi::Number::New(env, y),
                             Napi::Number::New(env, w), Napi::Number::New(env, h)});
        return rval.IsNumber() ? rval.As<Napi::Number>().Int32Value() : 0;
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("requestReadPixels failed: %s", e.Message().c_str()));
        return 0;
    }
}

bool EcRenderTarget::takeReadColor(int ticket, int ncomp, void *pbuf)
{
    auto pView = getView();
    if (pView == nullptr) return false;
    auto peer = pView->getPeerObj();
    auto env = peer.Env();

    Napi::Value rval;
    try {
        rval = pView->peerFn(PeerFn::takeReadPixels).Call(peer, {Napi::Number::New(env, ticket)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("takeReadPixels failed: %s", e.Message().c_str()));
        return false;
    }

    // null: not there yet (a peer that reads back asynchronously)
    if (!rval.IsTypedArray()) return false;
    Napi::Uint8Array arr = rval.As<Napi::Uint8Array>();
    gfx::RenderTarget::packPixels(arr.Data(), arr.ByteLength() / 4u, ncomp, pbuf);
    return true;
}

int EcRenderTarget::requestReadColorUInt(int idx, int x, int y, int w, int h)
{
    if ((m_nFlags & gfx::RT_COLOR_RGBA32UI) == 0 || idx != 0) return 0;

    auto pView = getView();
    if (pView == nullptr) return 0;
    auto peer = pView->getPeerObj();
    auto env = peer.Env();
    try {
        Napi::Value rval =
            pView->peerFn(PeerFn::requestReadPixelsUInt)
                .Call(peer, {Napi::String::New(env, m_fboName.c_str()),
                             Napi::Number::New(env, x), Napi::Number::New(env, y),
                             Napi::Number::New(env, w), Napi::Number::New(env, h)});
        return rval.IsNumber() ? rval.As<Napi::Number>().Int32Value() : 0;
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("requestReadPixelsUInt failed: %s", e.Message().c_str()));
        return 0;
    }
}

bool EcRenderTarget::takeReadColorUInt(int ticket, quint32 *pbuf)
{
    auto pView = getView();
    if (pView == nullptr) return false;
    auto peer = pView->getPeerObj();
    auto env = peer.Env();

    Napi::Value rval;
    try {
        rval = pView->peerFn(PeerFn::takeReadPixelsUInt)
                   .Call(peer, {Napi::Number::New(env, ticket)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("takeReadPixelsUInt failed: %s", e.Message().c_str()));
        return false;
    }

    // null: not there yet (a peer that reads back asynchronously)
    if (!rval.IsTypedArray()) return false;
    Napi::Uint32Array arr = rval.As<Napi::Uint32Array>();
    memcpy(pbuf, arr.Data(), arr.ByteLength());
    return true;
}

}  // namespace node_jsbr

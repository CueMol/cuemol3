#include <common.h>

#include "ElecView.hpp"
#include "ElecDisplayContext.hpp"
#include "ElecViewCap.hpp"

namespace node_jsbr {

ElecView::ElecView()
{
    MB_DPRINTLN("ElecView::ElecView() created %p", this);

    // ViewCap is a process-wide static shared by all views; set it once so
    // View::hasFBO() reports true and the off-screen AO/AA pipeline gate in
    // GUIView::drawScene becomes reachable. ElecViewCap performs no GL calls.
    if (qsys::View::getViewCap() == nullptr) {
        qsys::View::setViewCap(MB_NEW ElecViewCap());
    }

    m_bBound = false;
    setActive(false);
    m_pCtxt = new ElecDisplayContext();
    m_pCtxt->init(this);
}

ElecView::~ElecView() {}

//////////

LString ElecView::toString() const
{
    return LString("ElecView");
}

gfx::DisplayContext *ElecView::getDisplayContext()
{
    return m_pCtxt;
}

/// The end of a frame. A WebGL2 canvas shows what was drawn by itself; a peer
/// that records its commands submits them here.
void ElecView::swapBuffers()
{
    if (!isBound()) return;
    auto peer = getPeerObj();
    try {
        peerFn(PeerFn::endFrame).Call(peer, {});
    } catch (const Napi::Error &e) {
        reportPeerError(LString::format("endFrame failed: %s", e.Message().c_str()));
    }
}

/**
 * The peer has a new device. Every view of the peer is told; the first one
 * moves the peer's device count on, at which the resources on the peer make
 * themselves again as they are used (ElecGfxPeer::epoch()).
 */
void ElecView::deviceRestored()
{
    if (m_pPeer && m_nPeerEpochSeen == m_pPeer->epoch()) m_pPeer->deviceLost();
    if (m_pPeer) m_nPeerEpochSeen = m_pPeer->epoch();
    // The peer's context is back in its first state: give it this one's.
    m_pCtxt->setRenderState(m_pCtxt->getRenderState());
    GUIView::deviceRestored();
}

/**
 * Tear down while the GL context is still reachable.
 *
 * This used to be an empty override, which swallowed the base chain:
 * GUIView::unloading() releases the AO / AA pipeline's render targets and
 * primitives, View::unloading() cancels the view's timers and cleans the
 * display context. With none of that run, the pipeline was torn down from
 * ~GUIView instead -- where a buffer's destructor looks its view up by id,
 * takes a strong reference to an object already at refcount zero, and
 * re-enters the destructor on release (SIGTRAP). It never showed because
 * views were never destroyed until closing a tab started doing so.
 *
 * The JS peer stays attached: the base teardown deletes GL objects through
 * it, so it has to be alive here. It goes with the wrapper.
 */
void ElecView::unloading()
{
    GUIView::unloading();
}

bool ElecView::attach(Napi::Object peer)
{
    MB_DPRINTLN("ElecView::attach called");
    m_pPeer = ElecGfxPeer::forObject(peer);
    m_nPeerEpochSeen = m_pPeer->epoch();
    auto env = peer.Env();

    // // Create UBOs
    // createModelMatArrayBuf(env);
    // createProjMatArrayBuf(env);
    // createLightArrayBuf(env);

    m_bBound = true;

    // What the backend can do is asked once, here, and not found out later
    // by something that fails to be made.
    if (auto *pCap = dynamic_cast<ElecViewCap *>(qsys::View::getViewCap())) {
        try {
            Napi::Value caps = peerFn(PeerFn::getCaps).Call(peer, {});
            if (caps.IsObject()) {
                Napi::Object o = caps.As<Napi::Object>();
                pCap->setFromPeer(o.Get("floatColorTarget").ToBoolean().Value(),
                                  o.Get("compute").ToBoolean().Value());
            }
        } catch (const Napi::Error &e) {
            reportPeerError(LString::format("getCaps failed: %s", e.Message().c_str()));
        }
    }

    setUpProjMat(-1, -1);

    // setLighting(0.2f, 0.8f, 0.4f, 32.0f);
    // setLightDir(Vector4D(1.0, 1.0, 1.5, 0.0));
    // updateLightingUBO();

    if (useSclFac()) {
        m_pCtxt->setPixSclFac(getSclFacX());
    }

    return true;
}

//////////

void registerViewFactory()
{
    qsys::View::setViewFactory(MB_NEW ElecViewFactory());
}

}  // namespace node_jsbr

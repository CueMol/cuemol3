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

// SPIKE: tell the peer the frame is complete. WebGL2 presents by itself; a
// WebGPU peer has to submit what it recorded, and cannot tell where a frame
// ends from the draw calls alone.
void ElecView::swapBuffers()
{
    if (!m_bBound) return;
    auto peer = getPeerObj();
    try {
        peerFn(PeerFn::endFrame).Call(peer, {});
    } catch (const Napi::Error &e) {
        reportPeerError(LString::format("endFrame failed: %s", e.Message().c_str()));
    }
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

Napi::Function ElecView::peerFn(PeerFn fn)
{
    Napi::FunctionReference &ref = m_peerFns[static_cast<int>(fn)];
    if (ref.IsEmpty()) {
        const Napi::Object peer = m_peerObjRef.Value();
        const Napi::Value v = peer.Get(peerFnName(fn));
        if (v.IsFunction()) {
            ref = Napi::Persistent(v.As<Napi::Function>());
        } else {
            // A broken contract (gfxManagerContract.test.ts guards it). Stand
            // in a function that does nothing, so the caller needs no branch.
            reportPeerError(LString::format("the peer has no method %s", peerFnName(fn)));
            ref = Napi::Persistent(
                Napi::Function::New(peer.Env(), [](const Napi::CallbackInfo &) {}));
        }
    }
    return ref.Value();
}

// static
void ElecView::reportPeerError(const LString &what)
{
    // A failing call usually fails again on every frame.
    static unsigned long nReported = 0;
    ++nReported;
    if (nReported <= 20 || nReported % 1000 == 0) {
        LOG_DPRINTLN("Graphics peer call failed (%lu so far): %s", nReported, what.c_str());
    }
}

bool ElecView::attach(Napi::Object peer)
{
    MB_DPRINTLN("ElecView::attach called");
    m_peerObjRef = Napi::Persistent(peer);
    // Another peer has its own methods.
    for (auto &ref : m_peerFns) ref.Reset();
    auto env = peer.Env();

    // // Create UBOs
    // createModelMatArrayBuf(env);
    // createProjMatArrayBuf(env);
    // createLightArrayBuf(env);

    m_bBound = true;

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

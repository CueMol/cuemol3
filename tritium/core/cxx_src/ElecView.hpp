#pragma once

#include <napi.h>

#include <qsys/Scene.hpp>
#include <qsys/qsys.hpp>
#include <qsys/GUIView.hpp>

#include "ElecGfxPeer.hpp"

namespace node_jsbr {

class ElecDisplayContext;

class ElecView : public qsys::GUIView
{
private:
    bool m_bBound;

    ElecDisplayContext *m_pCtxt;

    /// The JS peer this view draws through (shared with the other views
    /// on the same canvas); null until attach().
    ElecGfxPeerPtr m_pPeer;
    /// The peer's device count this view last knew (deviceRestored()).
    int m_nPeerEpochSeen = 0;

    // ElecView(const ElecView &r);

public:
    using super_t = qsys::GUIView;

    ElecView();

    virtual ~ElecView();

    //////////

public:
    virtual LString toString() const override;

    virtual gfx::DisplayContext *getDisplayContext() override;

    virtual void swapBuffers() override;
    virtual void deviceRestored() override;

    virtual void unloading() override;

    bool attach(Napi::Object peer);

    bool isBound() const
    {
        return m_bBound;
    }

    const ElecGfxPeerPtr &getPeer() const
    {
        return m_pPeer;
    }

    // The three below forward to the peer; a caller must have checked
    // isBound().

    Napi::Object getPeerObj() const
    {
        return m_pPeer->getPeerObj();
    }

    Napi::Function peerFn(PeerFn fn)
    {
        return m_pPeer->peerFn(fn);
    }

    static void reportPeerError(const LString &what)
    {
        ElecGfxPeer::reportError(what);
    }
};

class ElecViewFactory : public qsys::ViewFactory
{
public:
    ElecViewFactory() {}
    virtual ~ElecViewFactory() {}
    virtual qsys::View *create() override
    {
        return MB_NEW ElecView();
    }
};

void registerViewFactory();

inline Napi::Object createBuffer(Napi::Env env, const void *src_data,
                                 size_t byte_length)
{
    Napi::ArrayBuffer ab = Napi::ArrayBuffer::New(env, byte_length);
    if (src_data) {
        memcpy(ab.Data(), src_data, byte_length);
    }
    return ab;
}

inline void copyToBuffer(Napi::ObjectReference &obj_ref, const void *src_data,
                         size_t byte_length)
{
    Napi::ArrayBuffer ab = obj_ref.Value().As<Napi::ArrayBuffer>();
    if (ab.ByteLength() < byte_length) {
        throw Napi::Error::New(obj_ref.Env(), "Buffer size is too small");
    }
    memcpy(ab.Data(), src_data, byte_length);
}

}  // namespace node_jsbr

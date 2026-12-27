#pragma once

#include <napi.h>

#include <qsys/Scene.hpp>
#include <qsys/qsys.hpp>
#include <qsys/GUIView.hpp>

#include "PeerApi.hpp"

namespace node_jsbr {

class ElecDisplayContext;

class ElecView : public qsys::GUIView
{
private:
    bool m_bBound;

    ElecDisplayContext *m_pCtxt;

    /// JS-side WebGL display manager
    Napi::ObjectReference m_peerObjRef;

    /// The peer's methods, looked up on first use (see peerFn).
    Napi::FunctionReference m_peerFns[static_cast<int>(PeerFn::COUNT)];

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

    virtual void unloading() override;

    bool attach(Napi::Object peer);

    bool isBound() const
    {
        return m_bBound;
    }

    auto getPeerObj() const
    {
        return m_peerObjRef.Value();
    }

    /// A method of the peer. The first call for a method looks it up by
    /// name and keeps it; for a peer without it the lack is reported and a
    /// function that does nothing stands in.
    Napi::Function peerFn(PeerFn fn);

    /// Report a peer call that threw. The caller goes on as before (the
    /// frame is drawn without that call), so this is the only trace of it:
    /// it goes to the application log in every build, the first times in
    /// full and then once in a while.
    static void reportPeerError(const LString &what);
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

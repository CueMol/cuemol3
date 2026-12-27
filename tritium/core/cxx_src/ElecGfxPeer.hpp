#pragma once

#include <napi.h>

#include <map>
#include <memory>
#include <string>
#include <vector>

#include <qlib/LString.hpp>

#include "PeerApi.hpp"

namespace node_jsbr {

//
// The JS graphics peer as the addon holds it: one object per JS peer, shared
// by every view bound to that peer and by every GPU resource made through it.
//
// The peer draws on one canvas for all its views and scenes, so what is made
// on it (buffers, textures, render targets, shader programs) belongs to it
// and not to the view that happened to be current. A resource keeps the peer
// alive and returns itself to it when it is destroyed, whether or not its
// view still exists.
//
class ElecGfxPeer
{
public:
    /// The holder of a JS peer object: the same one for the same object.
    static std::shared_ptr<ElecGfxPeer> forObject(const Napi::Object &peer);

    explicit ElecGfxPeer(const Napi::Object &peer);

    /// The peer to call, or nullptr when there is none to call any more:
    /// the JS environment is being torn down, and what is left of the
    /// scenes is destroyed after it. A resource's destructor asks here.
    static ElecGfxPeer *live(const std::shared_ptr<ElecGfxPeer> &p)
    {
        return (p && p->m_bAlive) ? p.get() : nullptr;
    }

    Napi::Object getPeerObj() const
    {
        return m_obj.Value();
    }

    /// A method of the peer. The first call for a method looks it up by
    /// name and keeps it; for a peer without it the lack is reported and a
    /// function that does nothing stands in.
    Napi::Function peerFn(PeerFn fn);

    /// Report a peer call that threw. The caller goes on as before (the
    /// frame is drawn without that call), so this is the only trace of it:
    /// it goes to the application log in every build, the first times in
    /// full and then once in a while.
    static void reportError(const qlib::LString &what);

    /// A shader object that uses the program `name` has been made. The JS
    /// side keeps one program per name whatever the number of scenes that
    /// load it, so the programs are counted here.
    void retainShader(const qlib::LString &name);

    /// A shader object that used the program `name` is gone; the last one
    /// takes the JS program with it.
    void releaseShader(const qlib::LString &name);

    /// The device of the peer, counted: it goes up each time the peer has
    /// lost its device (a WebGL context loss, a WebGPU device loss) and has
    /// a new one. Nothing made on the peer before exists any more. A
    /// resource remembers the count it was made at, and makes itself again
    /// when it is next used at another count; nobody has to visit them all.
    int epoch() const { return m_nEpoch; }

    /// The peer has a new device.
    void deviceLost();

    /// The uniform blocks the peer holds: the two every program shares, and
    /// one per program (by the program's name).
    enum BlockSlot { BLOCK_MATRICES, BLOCK_FOG, BLOCK_DRAW_PARAMS };

    /// A block is about to be given the value `data`. Returns false when
    /// the peer already holds exactly that value, so that it need not be
    /// sent again: a draw uses the values the blocks have when it is made,
    /// and most draws change one block or none.
    bool blockChanged(BlockSlot slot, const qlib::LString &prog, const void *data, size_t size);

    /// The peer's buffer of a program's block is new or gone: whatever is
    /// sent next for it is sent.
    void forgetBlock(const qlib::LString &prog);

private:
    static bool differs(std::vector<char> &held, const void *data, size_t size);

    std::vector<char> m_matrices;
    std::vector<char> m_fog;
    std::map<std::string, std::vector<char>> m_drawParams;

    Napi::ObjectReference m_obj;
    Napi::FunctionReference m_fns[static_cast<int>(PeerFn::COUNT)];
    std::map<std::string, int> m_shaderRefs;
    bool m_bAlive = true;
    int m_nEpoch = 0;
};

using ElecGfxPeerPtr = std::shared_ptr<ElecGfxPeer>;

}  // namespace node_jsbr

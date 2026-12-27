#include <common.h>

#include "ElecGfxPeer.hpp"

#include <cstring>

#include <vector>

namespace node_jsbr {

namespace {
// The live holders. There is one peer per canvas, so this holds one entry.
std::vector<std::weak_ptr<ElecGfxPeer>> &registry()
{
    static std::vector<std::weak_ptr<ElecGfxPeer>> s;
    return s;
}
}  // namespace

// static
std::shared_ptr<ElecGfxPeer> ElecGfxPeer::forObject(const Napi::Object &peer)
{
    auto &reg = registry();
    for (auto it = reg.begin(); it != reg.end();) {
        auto p = it->lock();
        if (!p) {
            it = reg.erase(it);
            continue;
        }
        if (p->getPeerObj().StrictEquals(peer)) return p;
        ++it;
    }
    auto p = std::make_shared<ElecGfxPeer>(peer);
    if (reg.empty()) {
        // Once the environment goes, no peer can be called and no reference
        // to it may be touched.
        peer.Env().AddCleanupHook([]() {
            for (auto &w : registry()) {
                if (auto q = w.lock()) {
                    q->m_bAlive = false;
                    q->m_obj.SuppressDestruct();
                    for (auto &f : q->m_fns) f.SuppressDestruct();
                }
            }
        });
    }
    reg.push_back(p);
    return p;
}

ElecGfxPeer::ElecGfxPeer(const Napi::Object &peer) : m_obj(Napi::Persistent(peer)) {}

Napi::Function ElecGfxPeer::peerFn(PeerFn fn)
{
    Napi::FunctionReference &ref = m_fns[static_cast<int>(fn)];
    if (ref.IsEmpty()) {
        const Napi::Object peer = m_obj.Value();
        const Napi::Value v = peer.Get(peerFnName(fn));
        if (v.IsFunction()) {
            ref = Napi::Persistent(v.As<Napi::Function>());
        } else {
            // A broken contract (gfxManagerContract.test.ts guards it). Stand
            // in a function that does nothing, so the caller needs no branch.
            reportError(qlib::LString::format("the peer has no method %s", peerFnName(fn)));
            ref = Napi::Persistent(
                Napi::Function::New(peer.Env(), [](const Napi::CallbackInfo &) {}));
        }
    }
    return ref.Value();
}

// static
void ElecGfxPeer::reportError(const qlib::LString &what)
{
    // A failing call usually fails again on every frame.
    static unsigned long nReported = 0;
    ++nReported;
    if (nReported <= 20 || nReported % 1000 == 0) {
        LOG_DPRINTLN("Graphics peer call failed (%lu so far): %s", nReported, what.c_str());
    }
}

bool ElecGfxPeer::differs(std::vector<char> &held, const void *data, size_t size)
{
    if (held.size() == size && (size == 0 || std::memcmp(held.data(), data, size) == 0))
        return false;
    const char *p = static_cast<const char *>(data);
    held.assign(p, p + size);
    return true;
}

bool ElecGfxPeer::blockChanged(BlockSlot slot, const qlib::LString &prog, const void *data,
                               size_t size)
{
    switch (slot) {
        case BLOCK_MATRICES:
            return differs(m_matrices, data, size);
        case BLOCK_FOG:
            return differs(m_fog, data, size);
        default:
            return differs(m_drawParams[prog.c_str()], data, size);
    }
}

void ElecGfxPeer::deviceLost()
{
    ++m_nEpoch;
    // The buffers of the blocks are new and hold nothing.
    m_matrices.clear();
    m_fog.clear();
    m_drawParams.clear();
}

void ElecGfxPeer::forgetBlock(const qlib::LString &prog)
{
    m_drawParams.erase(prog.c_str());
}

void ElecGfxPeer::retainShader(const qlib::LString &name)
{
    ++m_shaderRefs[std::string(name.c_str())];
}

void ElecGfxPeer::releaseShader(const qlib::LString &name)
{
    auto it = m_shaderRefs.find(std::string(name.c_str()));
    if (it == m_shaderRefs.end()) return;
    if (--it->second > 0) return;
    m_shaderRefs.erase(it);
    forgetBlock(name);
    if (!m_bAlive) return;

    auto peer = getPeerObj();
    try {
        peerFn(PeerFn::deleteShader).Call(peer, {Napi::String::New(peer.Env(), name.c_str())});
    } catch (const Napi::Error &e) {
        reportError(qlib::LString::format("deleteShader <%s> failed: %s", name.c_str(),
                                          e.Message().c_str()));
    }
}

}  // namespace node_jsbr

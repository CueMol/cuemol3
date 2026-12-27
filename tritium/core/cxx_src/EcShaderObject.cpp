//
// Electron shader object implementation for Node.js bridge
//

#include "EcShaderObject.hpp"

#include <qlib/FileStream.hpp>
#include <qsys/SysConfig.hpp>

#include "ElecView.hpp"

namespace node_jsbr {

EcShaderObject::~EcShaderObject()
{
    // The program is shared by name with the shader objects of other
    // scenes: the peer deletes it when the last of them goes.
    if (m_bRetained && m_pView) m_pView->releaseShader(getName());
}

bool EcShaderObject::loadShaders(const qlib::MapTable<qlib::LString> &file_names)
{
    // Kept, to make the program again on a new device of the peer.
    m_files = file_names;
    m_nEpoch = m_pView->epoch();
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto args = Napi::Object::New(env);
    const auto &name = getName();

    for (const auto &i : file_names) {
        qlib::LString src = loadFile(i.second);
        args.Set(i.first.c_str(), src.c_str());
    }

    auto method = m_pView->peerFn(PeerFn::createShader);
    try {
        auto rval = method.Call(peer, {Napi::String::New(env, name.c_str()), args});
        bool result = rval.As<Napi::Boolean>().Value();
        MB_DPRINTLN("EcShaderObject::loadShaders <%s> result: %s", name.c_str(),
                    result ? "OK" : "Failed");
        if (result && !m_bRetained) {
            m_pView->retainShader(name);
            m_bRetained = true;
        }
        return result;
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::loadShaders <%s> failed: %s", name.c_str(),
                    e.Message().c_str()));
        return false;
    }
}

qlib::LString EcShaderObject::loadFile(const qlib::LString &filename)
{
    auto pconf = qsys::SysConfig::getInstance();
    LString fnam = pconf->convPathName(filename);

    // read source file
    qlib::FileInStream fis;
    fis.open(fnam);
    char sbuf[1024];
    qlib::LString source;
    while (fis.ready()) {
        int n = fis.read(sbuf, 0, sizeof sbuf - 1);
        sbuf[n] = '\0';
        source += sbuf;
    }
    return source;
}

void EcShaderObject::enable()
{
    // The peer has a new device: the program is compiled again and gets its
    // block buffer back. (Another shader object of the same name may have
    // done it already; the peer then hands back what it has.)
    const bool bRemade = m_nEpoch != m_pView->epoch();
    if (bRemade) {
        loadShaders(qlib::MapTable<qlib::LString>(m_files));
        if (m_nUboSize > 0) initDrawParamsUBO(m_nUboSize);
    }

    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto method = m_pView->peerFn(PeerFn::enableShader);
    auto shaderName = Napi::String::New(env, getName().c_str());
    try {
        method.Call(peer, {shaderName});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::enable %s failed: %s", getName().c_str(),
                    e.Message().c_str()));
        return;
    }

    // The integer uniforms set by name are state of the program (the slots
    // of its samplers, set once when it was loaded): set them again.
    if (bRemade) {
        const std::map<std::string, std::vector<int>> ints = m_intUniforms;
        for (const auto &kv : ints) {
            const std::vector<int> &v = kv.second;
            const qlib::LString name(kv.first.c_str());
            switch (v.size()) {
                case 1: setUniform(name, v[0]); break;
                case 2: setUniform(name, v[0], v[1]); break;
                case 3: setUniform(name, v[0], v[1], v[2]); break;
                default: setUniform(name, v[0], v[1], v[2], v[3]); break;
            }
        }
    }
    MB_DPRINTLN("EcShaderObject::enable %s OK", getName().c_str());
}

void EcShaderObject::disable()
{
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto method = m_pView->peerFn(PeerFn::disableShader);
    try {
        method.Call(peer, {});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::disable %s failed: %s", getName().c_str(),
                    e.Message().c_str()));
        return;
    }

    MB_DPRINTLN("EcShaderObject::disable %s OK", getName().c_str());
}

void EcShaderObject::setUniform(const qlib::LString &name, int v0)
{
    m_intUniforms[name.c_str()] = {v0};

    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto method = m_pView->peerFn(PeerFn::setUniformI);
    try {
        method.Call(peer,
                    {Napi::String::New(env, getName().c_str()),
                     Napi::String::New(env, name.c_str()), Napi::Number::New(env, v0)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::setUniformI %s.%s failed: %s", getName().c_str(),
                    name.c_str(), e.Message().c_str()));
        return;
    }
}

void EcShaderObject::setUniform(const qlib::LString &name, int v0, int v1)
{
    m_intUniforms[name.c_str()] = {v0, v1};

    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto method = m_pView->peerFn(PeerFn::setUniformI);
    try {
        method.Call(peer, {Napi::String::New(env, getName().c_str()),
                           Napi::String::New(env, name.c_str()),
                           Napi::Number::New(env, v0), Napi::Number::New(env, v1)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::setUniformI %s.%s failed: %s", getName().c_str(),
                    name.c_str(), e.Message().c_str()));
        return;
    }
}

void EcShaderObject::setUniform(const qlib::LString &name, int v0, int v1, int v2)
{
    m_intUniforms[name.c_str()] = {v0, v1, v2};

    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto method = m_pView->peerFn(PeerFn::setUniformI);
    try {
        method.Call(peer,
                    {Napi::String::New(env, getName().c_str()),
                     Napi::String::New(env, name.c_str()), Napi::Number::New(env, v0),
                     Napi::Number::New(env, v1), Napi::Number::New(env, v2)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::setUniformI %s.%s failed: %s", getName().c_str(),
                    name.c_str(), e.Message().c_str()));
        return;
    }
}

void EcShaderObject::setUniform(const qlib::LString &name, int v0, int v1, int v2,
                                int v3)
{
    m_intUniforms[name.c_str()] = {v0, v1, v2, v3};

    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto method = m_pView->peerFn(PeerFn::setUniformI);
    try {
        method.Call(peer, {Napi::String::New(env, getName().c_str()),
                           Napi::String::New(env, name.c_str()),
                           Napi::Number::New(env, v0), Napi::Number::New(env, v1),
                           Napi::Number::New(env, v2), Napi::Number::New(env, v3)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::setUniformI %s.%s failed: %s", getName().c_str(),
                    name.c_str(), e.Message().c_str()));
        return;
    }
}

void EcShaderObject::setUniformF(const qlib::LString &name, float v0)
{
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto method = m_pView->peerFn(PeerFn::setUniformF);
    try {
        method.Call(peer,
                    {Napi::String::New(env, getName().c_str()),
                     Napi::String::New(env, name.c_str()), Napi::Number::New(env, v0)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::setUniformF %s.%s failed: %s", getName().c_str(),
                    name.c_str(), e.Message().c_str()));
        return;
    }
}

void EcShaderObject::setUniformF(const qlib::LString &name, float v0, float v1)
{
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto method = m_pView->peerFn(PeerFn::setUniformF);
    try {
        method.Call(peer, {Napi::String::New(env, getName().c_str()),
                           Napi::String::New(env, name.c_str()),
                           Napi::Number::New(env, v0), Napi::Number::New(env, v1)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::setUniformF %s.%s failed: %s", getName().c_str(),
                    name.c_str(), e.Message().c_str()));
        return;
    }
}

void EcShaderObject::setUniformF(const qlib::LString &name, float v0, float v1,
                                 float v2)
{
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto method = m_pView->peerFn(PeerFn::setUniformF);
    try {
        method.Call(peer,
                    {Napi::String::New(env, getName().c_str()),
                     Napi::String::New(env, name.c_str()), Napi::Number::New(env, v0),
                     Napi::Number::New(env, v1), Napi::Number::New(env, v2)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::setUniformF %s.%s failed: %s", getName().c_str(),
                    name.c_str(), e.Message().c_str()));
        return;
    }
}

void EcShaderObject::setUniformF(const qlib::LString &name, float v0, float v1,
                                 float v2, float v3)
{
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto method = m_pView->peerFn(PeerFn::setUniformF);
    try {
        method.Call(peer, {Napi::String::New(env, getName().c_str()),
                           Napi::String::New(env, name.c_str()),
                           Napi::Number::New(env, v0), Napi::Number::New(env, v1),
                           Napi::Number::New(env, v2), Napi::Number::New(env, v3)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::setUniformF %s.%s failed: %s", getName().c_str(),
                    name.c_str(), e.Message().c_str()));
        return;
    }
}

void EcShaderObject::setMatrix(const qlib::LString &name, const qlib::Matrix4D &mat)
{
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    // Column-major: ai(1)..ai(16) maps to m_value[0..15]
    auto arr = Napi::Float32Array::New(env, 16);
    for (int i = 0; i < 16; ++i) arr[i] = static_cast<float>(mat.ai(i + 1));
    auto method = m_pView->peerFn(PeerFn::setMatrix);
    try {
        method.Call(peer, {Napi::String::New(env, getName().c_str()),
                           Napi::String::New(env, name.c_str()), arr});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::setMatrix %s.%s failed: %s", getName().c_str(),
                    name.c_str(), e.Message().c_str()));
        return;
    }
}

void EcShaderObject::setMatrix(const qlib::LString &name, const qlib::Matrix3D &mat)
{
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    // Column-major: ai(1)..ai(9) maps to m_value[0..8]
    auto arr = Napi::Float32Array::New(env, 9);
    for (int i = 0; i < 9; ++i) arr[i] = static_cast<float>(mat.ai(i + 1));
    auto method = m_pView->peerFn(PeerFn::setMatrix);
    try {
        method.Call(peer, {Napi::String::New(env, getName().c_str()),
                           Napi::String::New(env, name.c_str()), arr});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::setMatrix %s.%s failed: %s", getName().c_str(),
                    name.c_str(), e.Message().c_str()));
        return;
    }
}

int EcShaderObject::getAttribLocation(const char *)
{
    return -1;
}

void EcShaderObject::setupViewport(gfx::DisplayContext *pdc)
{
    const Vector4D &vp = pdc->getViewport();
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto method = m_pView->peerFn(PeerFn::setViewport);
    try {
        method.Call(peer, {Napi::Number::New(env, vp.x()), Napi::Number::New(env, vp.y()),
                           Napi::Number::New(env, vp.z()), Napi::Number::New(env, vp.w())});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::setupViewport failed: %s", e.Message().c_str()));
    }
}

void EcShaderObject::updateMatricesUBO(const void *data, size_t size)
{
    if (!m_pView->blockChanged(ElecGfxPeer::BLOCK_MATRICES, getName(), data, size)) return;
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto buf = createBuffer(env, data, size);
    auto method = m_pView->peerFn(PeerFn::updateMatricesUBO);
    try {
        method.Call(peer, {buf});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::updateMatricesUBO failed: %s", e.Message().c_str()));
    }
}

void EcShaderObject::updateFogUBO(const void *data, size_t size)
{
    if (!m_pView->blockChanged(ElecGfxPeer::BLOCK_FOG, getName(), data, size)) return;
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto buf = createBuffer(env, data, size);
    auto method = m_pView->peerFn(PeerFn::updateFogUBO);
    try {
        method.Call(peer, {buf});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::updateFogUBO failed: %s", e.Message().c_str()));
    }
}

void EcShaderObject::initDrawParamsUBO(size_t size)
{
    // The peer may make a new buffer (another size): send the next value.
    m_pView->forgetBlock(getName());
    m_nUboSize = size;
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto method = m_pView->peerFn(PeerFn::initDrawParamsUBO);
    try {
        method.Call(peer, {Napi::String::New(env, getName().c_str()),
                           Napi::Number::New(env, (double)size)});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::initDrawParamsUBO failed: %s", e.Message().c_str()));
    }
}

void EcShaderObject::updateDrawParamsUBO(const void *data, size_t size)
{
    if (!m_pView->blockChanged(ElecGfxPeer::BLOCK_DRAW_PARAMS, getName(), data, size)) return;
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto buf = createBuffer(env, data, size);
    auto method = m_pView->peerFn(PeerFn::updateDrawParamsUBO);
    try {
        method.Call(peer, {Napi::String::New(env, getName().c_str()), buf});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("EcShaderObject::updateDrawParamsUBO failed: %s", e.Message().c_str()));
    }
}

// void EcShaderObject::destroy()
// {
//     auto peer = m_pView->getPeerObj();
//     auto env = peer.Env();
//     auto method = peer.Get("deleteShader").As<Napi::Function>();
//     method.Call(peer, {Napi::String::New(env, getName().c_str())});
// }

}  // namespace node_jsbr

#include <common.h>

#include "ElecDisplayContext.hpp"
#include "EcShaderObject.hpp"
#include "ElecView.hpp"
#include "EcBufferRep.hpp"
#include "EcTexRep.hpp"
#include "EcRenderTarget.hpp"
#include "EcDataTexture.hpp"
#include "EcFloatDataTexture.hpp"

#include <gfx/AbstDrawAttrs.hpp>
#include <gfx/RenderPass.hpp>
#include <gfx/RenderTarget.hpp>
#include <gfx/DataTexture.hpp>

#include <qlib/FileStream.hpp>
#include <qsys/SysConfig.hpp>

namespace node_jsbr {

ElecDisplayContext::~ElecDisplayContext() {}

void ElecDisplayContext::init(ElecView *pView)
{
    m_pView = pView;
    setTargetView(pView);
}

/// The whole state goes to the peer as one number (RenderState::pack()); the
/// peer applies what differs from the state the GL context is in.
void ElecDisplayContext::applyRenderState(const gfx::RenderState &st)
{
    if (!m_pView || !m_pView->isBound()) return;
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    auto method = m_pView->peerFn(PeerFn::setRenderState);
    try {
        method.Call(peer, {Napi::Number::New(env, st.pack())});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("ElecDisplayContext::applyRenderState> Error: %s", e.Message().c_str()));
    }
}

void ElecDisplayContext::clearStencil()
{
    if (!m_pView || !m_pView->isBound()) return;
    auto peer = m_pView->getPeerObj();
    auto method = m_pView->peerFn(PeerFn::clearStencil);
    try {
        method.Call(peer, {});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("ElecDisplayContext::clearStencil> Error: %s", e.Message().c_str()));
    }
}

namespace {
/// The name the peer knows a target by; the empty name is the screen.
LString peerTargetName(gfx::RenderTarget *p)
{
    return p != nullptr ? static_cast<EcRenderTarget *>(p)->getPeerName() : LString();
}
}  // namespace

void ElecDisplayContext::applyBeginPass(const gfx::PassDesc &desc)
{
    if (!m_pView || !m_pView->isBound()) return;
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    try {
        m_pView->peerFn(PeerFn::beginPass)
            .Call(peer, {Napi::String::New(env, peerTargetName(desc.target).c_str()),
                         Napi::Boolean::New(env, desc.clearColor),
                         Napi::Boolean::New(env, desc.clearDepth),
                         Napi::Number::New(env, desc.color[0]),
                         Napi::Number::New(env, desc.color[1]),
                         Napi::Number::New(env, desc.color[2]),
                         Napi::Number::New(env, desc.color[3])});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("beginPass failed: %s", e.Message().c_str()));
    }
}

void ElecDisplayContext::copyDepth(gfx::RenderTarget *pSrc, gfx::RenderTarget *pDst)
{
    if (pSrc == nullptr || pDst == nullptr || !m_pView || !m_pView->isBound()) return;
    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();
    try {
        m_pView->peerFn(PeerFn::copyDepth)
            .Call(peer, {Napi::String::New(env, peerTargetName(pSrc).c_str()),
                         Napi::String::New(env, peerTargetName(pDst).c_str())});
    } catch (const Napi::Error &e) {
        ElecView::reportPeerError(LString::format("copyDepth failed: %s", e.Message().c_str()));
    }
}

bool ElecDisplayContext::setCurrent()
{
    return m_pView != nullptr && m_pView->isBound();
}

bool ElecDisplayContext::isCurrent() const
{
    return true;
}

gfx::ShaderObject *ElecDisplayContext::createShaderObject(const LString &name,
                                                          const LString &vert_path,
                                                          const LString &frag_path)
{
    if (m_pView == nullptr || !m_pView->isBound()) return nullptr;
    auto *pPO = new EcShaderObject(m_pView->getPeer());
    pPO->setName(name);

    try {
        qlib::MapTable<qlib::LString> file_names;
        file_names.set("vertex", vert_path);
        file_names.set("fragment", frag_path);
        // false: the program did not compile or link (the JS side logs why).
        // The caller gets no shader and draws nothing with it, where it used
        // to get one that failed at every use.
        if (!pPO->loadShaders(file_names)) {
            LOG_DPRINTLN("ElecDisplayContext> ERROR: shader %s was not created.", name.c_str());
            delete pPO;
            return nullptr;
        }
    } catch (...) {
        LOG_DPRINTLN("ElecDisplayContext> ERROR: loadShader(%s) failed.", name.c_str());
        delete pPO;
        return nullptr;
    }

    MB_DPRINTLN("createShaderObject> OK: pPO=%p", pPO);
    return pPO;
}

gfx::BufTexRep *ElecDisplayContext::createBufTexRep()
{
    MB_DPRINTLN("createBufTexRep called");
    return nullptr;
}

gfx::VBORep *ElecDisplayContext::createVBORep(const gfx::AbstDrawAttrs &da)
{
    MB_DPRINTLN("createVBORep called");
    auto pRep = MB_NEW EcBufferRep();
    pRep->create(this, da);
    return pRep;
}

gfx::PixRep *ElecDisplayContext::createPixRep(const gfx::PixelBuffer &pb)
{
    MB_DPRINTLN("createPixRep called");
    auto pRep = MB_NEW EcTexRep();
    pRep->create(this, pb);
    return pRep;
}

gfx::RenderTarget *ElecDisplayContext::createRenderTarget(int w, int h, int flags)
{
    auto *pRT = MB_NEW EcRenderTarget();
    if (!pRT->init(this, w, h, flags)) {
        delete pRT;
        return nullptr;
    }
    return pRT;
}

gfx::DataTexture *ElecDisplayContext::createDataTexture(int w, int h, int ncomp,
                                                        bool linear, const void *data)
{
    auto *pTex = MB_NEW EcDataTexture();
    if (!pTex->create(this, w, h, ncomp, linear, data)) {
        delete pTex;
        return nullptr;
    }
    return pTex;
}

gfx::FloatDataTexture *ElecDisplayContext::createFloatDataTexture()
{
    // The texture is allocated later via FloatDataTexture::create(w, h, ncomp);
    // pass this context so it can resolve the target view at that point.
    return MB_NEW EcFloatDataTexture(this);
}

gfx::DataTexture *ElecDisplayContext::createDataTextureFromFile(const LString &path,
                                                               int w, int h, int ncomp,
                                                               bool linear)
{
    const size_t expect = size_t(w) * size_t(h) * size_t(ncomp);

    // Resolve the %%CONFDIR%% path the same way shader files are loaded.
    qsys::SysConfig *pconf = qsys::SysConfig::getInstance();
    LString fnam = pconf->convPathName(path);

    std::vector<quint8> buf;
    buf.reserve(expect);
    try {
        qlib::FileInStream fis;
        fis.open(fnam);
        char tmp[4096];
        while (fis.ready()) {
            int n = fis.read(tmp, 0, sizeof tmp);
            if (n <= 0) break;
            buf.insert(buf.end(), tmp, tmp + n);
        }
    } catch (...) {
        LOG_DPRINTLN("ElecDisplayContext> cannot read data texture: %s", fnam.c_str());
        return nullptr;
    }

    if (buf.size() != expect) {
        LOG_DPRINTLN("ElecDisplayContext> data texture %s size mismatch (%zu != %zu)",
                     fnam.c_str(), buf.size(), expect);
        return nullptr;
    }

    return createDataTexture(w, h, ncomp, linear, buf.data());
}

void ElecDisplayContext::allocBuffer(gfx::AbstDrawAttrs &ada, int nvert, int nind)
{
    if (m_pView == nullptr || !m_pView->isBound()) {
        // Fallback: behave like the default impl when no peer is available.
        ada.allocOwnedData(nvert);
        if (nind > 0) ada.allocOwnedIndData(nind);
        return;
    }

    auto peer = m_pView->getPeerObj();
    auto env = peer.Env();

    // Vertex buffer: allocate the V8 ArrayBuffer and refer the C++ side
    // (m_data via DrawAttrArray::setDataRef) at the same backing store.
    const size_t vert_bytes = static_cast<size_t>(nvert) * ada.getElemSize();
    Napi::ArrayBuffer vert_ab = Napi::ArrayBuffer::New(env, vert_bytes);
    auto *pVertRef = new Napi::ObjectReference();
    pVertRef->Reset(vert_ab, 1);  // strong ref; AbstDrawAttrs finalizer resets it
    ada.setDataRef(vert_ab.Data(), nvert);
    ada.setExtDataHandle(pVertRef);
    ada.setDataFinalizer([pVertRef]() {
        pVertRef->Reset();
        delete pVertRef;
    });

    if (nind > 0) {
        const size_t ind_bytes = static_cast<size_t>(nind) * ada.getIndElemSize();
        Napi::ArrayBuffer ind_ab = Napi::ArrayBuffer::New(env, ind_bytes);
        auto *pIndRef = new Napi::ObjectReference();
        pIndRef->Reset(ind_ab, 1);
        ada.setIndDataRef(ind_ab.Data(), nind);
        ada.setExtIndDataHandle(pIndRef);
        ada.setIndDataFinalizer([pIndRef]() {
            pIndRef->Reset();
            delete pIndRef;
        });
    }
}

}  // namespace node_jsbr

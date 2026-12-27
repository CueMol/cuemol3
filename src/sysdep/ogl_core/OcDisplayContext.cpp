// -*-Mode: C++;-*-
//
//  OpenGL display context implementation
//

#include <common.h>
#include "OglCommon.hpp"

#include "OcDisplayContext.hpp"
#include "OcPixDraw.hpp"
#include "OcBufferRep.hpp"

#include <sysdep/OglProgramObject.hpp>

#include <gfx/PixelBuffer.hpp>
#include <gfx/RenderPass.hpp>
#include <gfx/RenderTarget.hpp>
#include "OcBufTexRep.hpp"
#include "OcRenderTarget.hpp"
#include "OcDataTexture.hpp"
#include "OcFloatDataTexture.hpp"
#include <gfx/SolidColor.hpp>
#include <gfx/Mesh.hpp>
#include <gfx/AbstDrawAttrs.hpp>
#include <gfx/ColProfMgr.hpp>

#include <sysdep/OglError.hpp>

#include <qlib/FileStream.hpp>
#include <qsys/SysConfig.hpp>
#include <gfx/DataTexture.hpp>

namespace sysdep {

using gfx::AbstDrawElem;
using gfx::DisplayContext;

OcDisplayContext::OcDisplayContext() : super_t()
{
    // OcView::setup() turns face culling on for the context.
    initRenderState(gfx::RenderState().withCull(true));
}

OcDisplayContext::~OcDisplayContext() {}

//////////

namespace {
void glSet(GLenum cap, bool b)
{
    if (b)
        glEnable(cap);
    else
        glDisable(cap);
}
}  // namespace

/// The whole state is applied each time: the calls are cheap here, and the
/// result does not depend on what was applied before. The stencil stages
/// (slab caps) are not implemented in this backend (hasClipCapPass()).
void OcDisplayContext::applyRenderState(const gfx::RenderState &st)
{
    glSet(GL_BLEND, st.blend);
    switch (st.blendMode) {
        case gfx::RenderState::BLEND_ADD:
            glBlendFunc(GL_ONE, GL_ONE);
            break;
        case gfx::RenderState::BLEND_VEIL:
            glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
            break;
        case gfx::RenderState::BLEND_INVERT:
            glBlendFunc(GL_ONE_MINUS_DST_COLOR, GL_ZERO);
            break;
        default:
            glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
            break;
    }
    glSet(GL_DEPTH_TEST, st.depthTest);
    glDepthMask(st.depthWrite ? GL_TRUE : GL_FALSE);
    glSet(GL_CULL_FACE, st.cull);
    glFrontFace(st.frontCCW ? GL_CCW : GL_CW);
}

void OcDisplayContext::applyBeginPass(const gfx::PassDesc &desc)
{
    if (desc.target != nullptr) {
        static_cast<OcRenderTarget *>(desc.target)->beginPass(desc);
        return;
    }
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    const qlib::Vector4D vp = getViewport();
    glViewport(GLint(vp.x()), GLint(vp.y()), GLsizei(vp.z()), GLsizei(vp.w()));
    GLbitfield mask = 0;
    if (desc.clearColor) {
        glClearColor(desc.color[0], desc.color[1], desc.color[2], desc.color[3]);
        mask |= GL_COLOR_BUFFER_BIT;
    }
    if (desc.clearDepth) mask |= GL_DEPTH_BUFFER_BIT;
    if (mask != 0) glClear(mask);
}

void OcDisplayContext::applyEndPass(gfx::RenderTarget *pTarget)
{
    if (pTarget != nullptr) static_cast<OcRenderTarget *>(pTarget)->endPass();
}

void OcDisplayContext::copyDepth(gfx::RenderTarget *pSrc, gfx::RenderTarget *pDst)
{
    if (pSrc == nullptr || pDst == nullptr) return;
    static_cast<OcRenderTarget *>(pSrc)->copyDepthTo(static_cast<OcRenderTarget *>(pDst));
}

gfx::VBORep *OcDisplayContext::createVBORep(const gfx::AbstDrawAttrs &ada)
{
    OcBufferRep *pRep = MB_NEW OcBufferRep();
    pRep->create(this, ada);
    return pRep;
}

gfx::PixRep *OcDisplayContext::createPixRep(const gfx::PixelBuffer &pixbuf)
{
    OcTexRep *pRep = MB_NEW OcTexRep();
    pRep->create(this, pixbuf);
    return pRep;
}

gfx::BufTexRep *OcDisplayContext::createBufTexRep()
{
    OcBufTexRep *p = MB_NEW OcBufTexRep();
    p->init(this);
    return p;
}

gfx::RenderTarget *OcDisplayContext::createRenderTarget(int w, int h, int flags)
{
    OcRenderTarget *p = MB_NEW OcRenderTarget();
    if (!p->init(this, w, h, flags)) {
        delete p;
        return nullptr;
    }
    return p;
}

gfx::DataTexture *OcDisplayContext::createDataTexture(int w, int h, int ncomp,
                                                     bool linear, const void *data)
{
    OcDataTexture *p = MB_NEW OcDataTexture();
    if (!p->init(this, w, h, ncomp, linear, data)) {
        delete p;
        return nullptr;
    }
    return p;
}

gfx::FloatDataTexture *OcDisplayContext::createFloatDataTexture()
{
    // The texture is allocated later via FloatDataTexture::create(w, h, ncomp);
    // pass this context so it can resolve the view ID at that point.
    return MB_NEW OcFloatDataTexture(this);
}

gfx::DataTexture *OcDisplayContext::createDataTextureFromFile(const LString &path,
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
        LOG_DPRINTLN("OcDisplayContext> cannot read data texture: %s", fnam.c_str());
        return nullptr;
    }

    if (buf.size() != expect) {
        LOG_DPRINTLN("OcDisplayContext> data texture %s size mismatch (%zu != %zu)",
                     fnam.c_str(), buf.size(), expect);
        return nullptr;
    }

    return createDataTexture(w, h, ncomp, linear, buf.data());
}

//////////

gfx::ShaderObject *OcDisplayContext::createShaderObject(const LString &name,
                                                        const LString &vert_path,
                                                        const LString &frag_path)
{
    OglProgramObject *pPO = new OglProgramObject();
    if (!pPO->init()) {
        LOG_DPRINTLN("OcDisplayContext> ERROR: cannot initialize OglProgramObject <%s>.",
                     name.c_str());
        delete pPO;
        return nullptr;
    }

    try {
        pPO->loadShader("vert", vert_path, GL_VERTEX_SHADER);
        pPO->loadShader("frag", frag_path, GL_FRAGMENT_SHADER);
        pPO->link();
    } catch (...) {
        LOG_DPRINTLN("OcDisplayContext> FATAL ERROR: loadShader(%s) failed!!", name.c_str());
        delete pPO;
        return nullptr;
    }

    pPO->setName(name);
    return pPO;
}

}  // namespace sysdep

// -*-Mode: C++;-*-
//
//  OpenGL off-screen render target (framebuffer object)
//

#include <common.h>

#include "OcRenderTarget.hpp"
#include "OglCommon.hpp"

#include <gfx/DisplayContext.hpp>
#include <gfx/RenderPass.hpp>
#include <qsys/SceneManager.hpp>
#include <sysdep/OglError.hpp>

namespace sysdep {

OcRenderTarget::OcRenderTarget()
    : m_nViewID(0),
      m_nFBO(0),
      m_nColorTex(0),
      m_nDepthTex(0),
      m_nNormalTex(0),
      m_nMaterialTex(0),
      m_nWidth(0),
      m_nHeight(0),
      m_nFlags(0)
{
}

bool OcRenderTarget::init(gfx::DisplayContext *pdc, int w, int h, int flags)
{
    m_nViewID = pdc->getViewID();
    m_nWidth = w;
    m_nHeight = h;
    m_nFlags = flags;

    GLuint fbo = 0;
    glGenFramebuffers(1, &fbo);
    m_nFBO = fbo;

    GLuint tex = 0;
    glGenTextures(1, &tex);
    m_nColorTex = tex;

    if (m_nFlags & gfx::RT_DEPTH_TEX) {
        tex = 0;
        glGenTextures(1, &tex);
        m_nDepthTex = tex;
    }

    if (m_nFlags & gfx::RT_NORMAL_RGBA16F) {
        tex = 0;
        glGenTextures(1, &tex);
        m_nNormalTex = tex;
        if (m_nFlags & gfx::RT_MATERIAL_RGBA8) {
            tex = 0;
            glGenTextures(1, &tex);
            m_nMaterialTex = tex;
        }
    }
    CHK_GLERROR("OcRenderTarget::init gen");

    allocAttachments(w, h);

    glBindFramebuffer(GL_FRAMEBUFFER, m_nFBO);

    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D,
                           m_nColorTex, 0);
    if (m_nDepthTex != 0) {
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D,
                               m_nDepthTex, 0);
    }

    if (m_nNormalTex != 0) {
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT1, GL_TEXTURE_2D,
                               m_nNormalTex, 0);
        if (m_nMaterialTex != 0) {
            glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT2, GL_TEXTURE_2D,
                                   m_nMaterialTex, 0);
            GLenum bufs[3] = {GL_COLOR_ATTACHMENT0, GL_COLOR_ATTACHMENT1,
                              GL_COLOR_ATTACHMENT2};
            glDrawBuffers(3, bufs);
        } else {
            GLenum bufs[2] = {GL_COLOR_ATTACHMENT0, GL_COLOR_ATTACHMENT1};
            glDrawBuffers(2, bufs);
        }
    } else {
        GLenum bufs[1] = {GL_COLOR_ATTACHMENT0};
        glDrawBuffers(1, bufs);
    }
    CHK_GLERROR("OcRenderTarget::init attach");

    GLenum status = glCheckFramebufferStatus(GL_FRAMEBUFFER);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);

    if (status != GL_FRAMEBUFFER_COMPLETE) {
        LOG_DPRINTLN("OcRenderTarget> FBO incomplete: 0x%x (%dx%d)", status, w, h);
        return false;
    }

    MB_DPRINTLN("OcRenderTarget::init view=%d fbo=%d color=%d depth=%d normal=%d (%dx%d) OK",
                (int)m_nViewID, m_nFBO, m_nColorTex, m_nDepthTex, m_nNormalTex, w, h);
    return true;
}

void OcRenderTarget::allocAttachments(int w, int h)
{
    // Color attachment 0 (RGBA8, RGBA16F float when RT_COLOR_RGBA16F, or
    // RGBA32UI integer when RT_COLOR_RGBA32UI; integer textures are not
    // filterable, so they are always NEAREST).
    const bool colorInt = isIntegerColor();
    const GLint colorFilter =
        ((m_nFlags & gfx::RT_COLOR_NEAREST) || colorInt) ? GL_NEAREST : GL_LINEAR;
    const bool colorFloat = (m_nFlags & gfx::RT_COLOR_RGBA16F) != 0;
    glBindTexture(GL_TEXTURE_2D, m_nColorTex);
    if (colorInt) {
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA32UI, w, h, 0, GL_RGBA_INTEGER,
                     GL_UNSIGNED_INT, nullptr);
    } else if (colorFloat) {
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA16F, w, h, 0, GL_RGBA, GL_FLOAT,
                     nullptr);
    } else {
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE,
                     nullptr);
    }
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, colorFilter);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, colorFilter);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);

    // Depth attachment (sampleable DEPTH_COMPONENT24)
    if (m_nDepthTex != 0) {
        glBindTexture(GL_TEXTURE_2D, m_nDepthTex);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_DEPTH_COMPONENT24, w, h, 0,
                     GL_DEPTH_COMPONENT, GL_UNSIGNED_INT, nullptr);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    }

    // Optional MRT normal attachment 1. Use RGBA16F (not RGB16F): RGB16F is not
    // a guaranteed color-renderable format, and on the Apple Metal-backed GL the
    // MRT writes to an RGB16F attachment silently fail (COLOR1 ends up with the
    // color buffer / garbage). RGBA16F is required to be color-renderable.
    if (m_nNormalTex != 0) {
        glBindTexture(GL_TEXTURE_2D, m_nNormalTex);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA16F, w, h, 0, GL_RGBA, GL_FLOAT,
                     nullptr);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    }

    // Optional MRT material attachment 2 (packed data: NEAREST).
    if (m_nMaterialTex != 0) {
        glBindTexture(GL_TEXTURE_2D, m_nMaterialTex);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE,
                     nullptr);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    }

    glBindTexture(GL_TEXTURE_2D, 0);
    CHK_GLERROR("OcRenderTarget::allocAttachments");
}

OcRenderTarget::~OcRenderTarget()
{
    if (m_nFBO == 0) return;

    qsys::ViewPtr rvw = qsys::SceneManager::getViewS(m_nViewID);
    if (rvw.isnull()) {
        MB_DPRINTLN("OcRenderTarget> unknown parent view (%d), FBO cannot be deleted",
                    (int)m_nViewID);
        return;
    }
    gfx::DisplayContext *pctxt = rvw->getDisplayContext();
    if (pctxt == nullptr) {
        MB_DPRINTLN("OcRenderTarget> view has no display context, FBO cannot be deleted");
        return;
    }
    pctxt->setCurrent();

    if (m_nColorTex != 0) glDeleteTextures(1, &m_nColorTex);
    if (m_nDepthTex != 0) glDeleteTextures(1, &m_nDepthTex);
    if (m_nNormalTex != 0) glDeleteTextures(1, &m_nNormalTex);
    if (m_nMaterialTex != 0) glDeleteTextures(1, &m_nMaterialTex);
    glDeleteFramebuffers(1, &m_nFBO);

    MB_DPRINTLN("OcRenderTarget> fbo=%d deleted", m_nFBO);
}

void OcRenderTarget::beginPass(const gfx::PassDesc &desc)
{
    glBindFramebuffer(GL_FRAMEBUFFER, m_nFBO);
    glViewport(0, 0, m_nWidth, m_nHeight);

    // Blending is enabled globally for the color pass, but it must not touch the
    // MRT normal attachment: the eye-space normal is not an alpha-composited
    // quantity, and blending it (the GL state applies to every draw buffer)
    // corrupts COLOR1. Disable blending for draw buffer 1 while this target is
    // bound; restore it in endPass().
    if (m_nNormalTex != 0) glDisablei(GL_BLEND, 1);
    if (m_nMaterialTex != 0) glDisablei(GL_BLEND, 2);

    clear(desc);
    CHK_GLERROR("OcRenderTarget::beginPass");
}

void OcRenderTarget::endPass()
{
    if (m_nNormalTex != 0) glEnablei(GL_BLEND, 1);
    if (m_nMaterialTex != 0) glEnablei(GL_BLEND, 2);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
}

void OcRenderTarget::clear(const gfx::PassDesc &desc)
{
    const GLfloat depth1 = 1.0f;
    const GLfloat zero[4] = {0.0f, 0.0f, 0.0f, 0.0f};
    if (desc.clearColor) {
        if (isIntegerColor()) {
            // Integer attachments are cleared with clearBufferuiv; glClear with
            // a float clear color does not apply to them. 0 = "nothing drawn".
            const GLuint uzero[4] = {0u, 0u, 0u, 0u};
            glClearBufferuiv(GL_COLOR, 0, uzero);
        } else {
            glClearBufferfv(GL_COLOR, 0, desc.color);
        }
        // The normal attachment is cleared to the sentinel (0,0,0), not to the
        // colour: pixels never covered by geometry keep it, so the GTAO pass
        // treats them as having no stored normal. Material (0,0,0,0) = none,
        // the composite falls back to the scene light.
        if (m_nNormalTex != 0) glClearBufferfv(GL_COLOR, 1, zero);
        if (m_nMaterialTex != 0) glClearBufferfv(GL_COLOR, 2, zero);
    }
    if (desc.clearDepth && m_nDepthTex != 0) glClearBufferfv(GL_DEPTH, 0, &depth1);
}

void OcRenderTarget::resize(int w, int h)
{
    if (w == m_nWidth && h == m_nHeight) return;
    m_nWidth = w;
    m_nHeight = h;
    allocAttachments(w, h);
}

void OcRenderTarget::bindColorTex(int idx, int texUnit)
{
    GLuint tex = (idx == 1 && m_nNormalTex != 0)     ? m_nNormalTex
                 : (idx == 2 && m_nMaterialTex != 0) ? m_nMaterialTex
                                                     : m_nColorTex;
    glActiveTexture(GL_TEXTURE0 + texUnit);
    glBindTexture(GL_TEXTURE_2D, tex);
}

void OcRenderTarget::bindDepthTex(int texUnit)
{
    glActiveTexture(GL_TEXTURE0 + texUnit);
    glBindTexture(GL_TEXTURE_2D, m_nDepthTex);
}

void OcRenderTarget::unbindTextures()
{
    glBindTexture(GL_TEXTURE_2D, 0);
}

int OcRenderTarget::requestReadColor(int idx, int x, int y, int w, int h)
{
    if (w <= 0 || h <= 0) return 0;
    while (m_colorReadbacks.size() >= 2) m_colorReadbacks.erase(m_colorReadbacks.begin());
    std::vector<quint8> &buf = m_colorReadbacks[++m_nLastTicket];
    buf.resize(size_t(w) * size_t(h) * 4u);
    glBindFramebuffer(GL_READ_FRAMEBUFFER, m_nFBO);
    glReadBuffer(GL_COLOR_ATTACHMENT0 + idx);
    glPixelStorei(GL_PACK_ALIGNMENT, 4);
    glReadPixels(x, y, w, h, GL_RGBA, GL_UNSIGNED_BYTE, buf.data());
    glBindFramebuffer(GL_READ_FRAMEBUFFER, 0);
    CHK_GLERROR("OcRenderTarget::requestReadColor");
    return m_nLastTicket;
}

bool OcRenderTarget::takeReadColor(int ticket, int ncomp, void *pbuf)
{
    auto it = m_colorReadbacks.find(ticket);
    if (it == m_colorReadbacks.end()) return false;
    gfx::RenderTarget::packPixels(it->second.data(), it->second.size() / 4u, ncomp, pbuf);
    m_colorReadbacks.erase(it);
    return true;
}

int OcRenderTarget::requestReadColorUInt(int idx, int x, int y, int w, int h)
{
    if (!isIntegerColor() || w <= 0 || h <= 0) return 0;
    // A request that is never taken must not pile up.
    while (m_readbacks.size() >= 8) m_readbacks.erase(m_readbacks.begin());
    std::vector<quint32> &buf = m_readbacks[++m_nLastTicket];
    buf.resize(size_t(w) * size_t(h) * 4u);
    glBindFramebuffer(GL_READ_FRAMEBUFFER, m_nFBO);
    glReadBuffer(GL_COLOR_ATTACHMENT0 + idx);
    glPixelStorei(GL_PACK_ALIGNMENT, 4);
    glReadPixels(x, y, w, h, GL_RGBA_INTEGER, GL_UNSIGNED_INT, buf.data());
    glBindFramebuffer(GL_READ_FRAMEBUFFER, 0);
    CHK_GLERROR("OcRenderTarget::requestReadColorUInt");
    return m_nLastTicket;
}

bool OcRenderTarget::takeReadColorUInt(int ticket, quint32 *pbuf)
{
    auto it = m_readbacks.find(ticket);
    if (it == m_readbacks.end()) return false;
    std::copy(it->second.begin(), it->second.end(), pbuf);
    m_readbacks.erase(it);
    return true;
}

void OcRenderTarget::copyDepthTo(OcRenderTarget *pDst)
{
    // The blit requires the same depth format; the targets share
    // DEPTH_COMPONENT24.
    glBindFramebuffer(GL_READ_FRAMEBUFFER, m_nFBO);
    glBindFramebuffer(GL_DRAW_FRAMEBUFFER, pDst->m_nFBO);
    glBlitFramebuffer(0, 0, m_nWidth, m_nHeight, 0, 0, m_nWidth, m_nHeight,
                      GL_DEPTH_BUFFER_BIT, GL_NEAREST);
    glBindFramebuffer(GL_READ_FRAMEBUFFER, 0);
    glBindFramebuffer(GL_DRAW_FRAMEBUFFER, 0);
    CHK_GLERROR("OcRenderTarget::copyDepthTo");
}

}  // namespace sysdep

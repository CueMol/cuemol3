// -*-Mode: C++;-*-
//
// Label/Pixel buffer cache implementation
//

#include <common.h>

#include "LabelCacheImpl.hpp"
#include "DisplayContext.hpp"

using namespace gfx;

namespace {

/// colour-managed code of pcol for the scene of pdc (white for a null colour)
qlib::quint32 devCode(DisplayContext *pdc, const ColorPtr &pcol)
{
  if (pcol.isnull()) return 0xFFFFFFFFu;
  return pcol->getDevCode(pdc->getSceneID());
}

}  // namespace

TextStyle LabelCacheImpl::makeStyle(DisplayContext *pdc) const
{
  TextStyle st;
  st.textColor = devCode(pdc, pdc->getColor());

  const LabelEffects &e = m_effects;
  if (e.outlineWidth > 0.0 && !e.outlineColor.isnull()) {
    st.outlineColor = devCode(pdc, e.outlineColor);
    st.outlineWidth = e.outlineWidth;
  }
  if (e.shadow && !e.shadowColor.isnull()) {
    st.shadowColor = mixAlpha(devCode(pdc, e.shadowColor), e.shadowAlpha);
    st.shadowOffsetX = e.shadowOffsetX;
    st.shadowOffsetY = e.shadowOffsetY;
    st.shadowBlur = e.shadowBlur;
  }
  if (e.bg && !e.bgColor.isnull()) {
    st.bgColor = mixAlpha(devCode(pdc, e.bgColor), e.bgAlpha);
    st.bgPadding = e.bgPadding;
    st.bgRadius = e.bgRadius;
  }
  return st;
}

void LabelCacheImpl::draw(DisplayContext *pdc)
{
  gfx::TextRenderManager *pTRM = gfx::TextRenderManager::getInstance();
  if (pTRM==NULL)
    return;

  double scl = pdc->getPixSclFac();
  pTRM->setupFont(m_dFontSize * scl, m_strFontName, m_strFontStyle, m_strFontWgt);

  const TextStyle style = makeStyle(pdc);
  pTRM->setupStyle(style.scaled(scl));

  bool bUseCache = false;
  if (m_dScaleFac<0.0) {
    bUseCache = true;
    m_dScaleFac = scl;
  }
  else if (qlib::isNear4(scl, m_dScaleFac)) {
    //MB_DPRINTLN("LabelCache> cache scl(%f) = draw scl (%f) --> use cache", m_dScaleFac, scl);
    bUseCache = true;
  }
  else {
    MB_DPRINTLN("LabelCache> cache scl(%f) != draw scl (%f) --> not use cache", m_dScaleFac, scl);
  }

  // The colours and effects are drawn into the images, so the style is part
  // of the cache key. It is compared at pixel scale 1 and only for the cached
  // path: drawing once at another scale (an image export) keeps the cache.
  if (bUseCache) {
    if (!m_bCacheStyleSet || m_cacheStyle != style) {
      dropImages();
      m_cacheStyle = style;
      m_bCacheStyleSet = true;
    }
  }

  // Blend the colour as usual but add up the alpha (ONE, ONE_MINUS_SRC_ALPHA):
  // the over-blend would lower the alpha of an opaque background under a
  // half-transparent shadow (the canvas is composited premultiplied, and a
  // transparent-background export would get a^2).
  pdc->setRenderState(pdc->getRenderState().withBlendMode(gfx::RenderState::BLEND_VEIL));

  PixBufCache::iterator iter = m_data.begin();
  PixBufCache::iterator eiter = m_data.end();
  for (; iter!=eiter; ++iter) {
    const Vector4D &pos = iter->pos;

    if (!bUseCache) {
      MB_DPRINTLN("LabelCache> Not use cache <%s>.", iter->str.c_str());
      gfx::PixelBuffer *pixbuf = MB_NEW gfx::PixelBuffer();
      if (!pTRM->renderText(iter->str, *pixbuf) || pixbuf->getWidth() <= 0 ||
          pixbuf->getHeight() <= 0) {
        delete pixbuf;
        continue;
      }
      pixbuf->setAnchorInTextBox(m_anchorX, m_anchorY);
      pdc->drawPixels(pos, *pixbuf, ColorPtr());
      delete pixbuf;
    }
    else {
      gfx::PixelBuffer *pixbuf = iter->pPixBuf;
      if (pixbuf==NULL) {
        pixbuf = MB_NEW gfx::PixelBuffer();
        MB_DPRINTLN("LabelCache> new pixbuf for <%s> created.", iter->str.c_str());
        if (!pTRM->renderText(iter->str, *pixbuf)) {
            LOG_DPRINTLN("LabelCache> render <%s> failed.", iter->str.c_str());
            delete pixbuf;
            continue;
        }
        MB_DPRINTLN("LabelCache> render <%s> OK.", iter->str.c_str());
        iter->pPixBuf = pixbuf;
      }
      // an empty text (e.g. a format giving "") has no image to draw
      if (pixbuf->getWidth() <= 0 || pixbuf->getHeight() <= 0)
        continue;
      pixbuf->setAnchorInTextBox(m_anchorX, m_anchorY);
      pdc->drawPixels(pos, *pixbuf, ColorPtr());
    }
  }

  pdc->setRenderState(pdc->getRenderState().withBlendMode(gfx::RenderState::BLEND_OVER));
}

void LabelCacheImpl::dropImages()
{
  for (PixCacheElem &elem : m_data) {
    if (elem.pPixBuf != NULL) {
      delete elem.pPixBuf;
      elem.pPixBuf = NULL;
    }
  }
}

void LabelCacheImpl::invalidateAll()
{
  PixBufCache::iterator iter = m_data.begin();
  PixBufCache::iterator eiter = m_data.end();
  for (; iter!=eiter; ++iter) {
    if (iter->pPixBuf!=NULL)
      delete iter->pPixBuf;
  }
  m_data.clear();
}

int LabelCacheImpl::addString(const Vector4D &pos, const LString &str)
{
  int rid = m_nNextID;
  m_data.push_back(PixCacheElem(m_nNextID, pos, str));
  ++m_nNextID;
  return rid;
}


bool LabelCacheImpl::remove(int id)
{
    PixBufCache::iterator iter = m_data.begin();
    PixBufCache::iterator eiter = m_data.end();
    for (; iter!=eiter; ++iter) {
        if (iter->m_nID==id) {
            MB_DPRINTLN("LabelCache> remove id=%d <%s> %p", id, iter->str.c_str(), iter->pPixBuf);
            if (iter->pPixBuf!=nullptr)
                delete iter->pPixBuf;
            m_data.erase(iter);
            return true;
        }
    }

    return false;
}

void LabelCacheImpl::setFont(double fs, const LString &fn, const LString &fsty, const LString &fw)
{
  m_dFontSize = fs;
  m_strFontName = fn;
  m_strFontStyle = fsty;
  m_strFontWgt = fw;
}

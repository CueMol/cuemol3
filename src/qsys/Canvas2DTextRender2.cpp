//
// Text rendering routine using HTML5 Canvas 2D
//

#include <common.h>

#include "Canvas2DTextRender2.hpp"

#include <qlib/Utils.hpp>

#include <qsys/ScrEventManager.hpp>
#include <gfx/TextImgBuf.hpp>

#include <cstring>

using namespace qsys;
using qlib::LString;

//////////////////////////////

Canvas2DTextRender2::Canvas2DTextRender2()
{
  m_dFontSize = 0.0;
}

Canvas2DTextRender2::~Canvas2DTextRender2()
{
}

//////////////////////////////


// make HTML5 CSS font name string
bool Canvas2DTextRender2::setupFont(double fontsize, const LString &fontname,
                                    const LString &font_style,
                                    const LString &font_wgt)
{
  LString cssfont;

  // Font style
  if (font_style.equalsIgnoreCase("italic")) {
    cssfont += "italic ";
  }
  else if (font_style.equalsIgnoreCase("oblique")) {
    cssfont += "oblique ";
  }
  //else if (font_style.equalsIgnoreCase("normal"))
  // normal may be default

  // Font weight
  if (font_wgt.equalsIgnoreCase("bold")) {
    cssfont += "bold ";
  }
  //if (font_wgt.equalsIgnoreCase("normal")) {
  // default is normal

  // Font size (always in pixel)
  cssfont += LString::format("%dpx ", int(fontsize));
  cssfont += fontname;

  m_dFontSize = fontsize;
  m_strFontName = fontname;
  m_strCSSFont = cssfont;

  return true;
}


class TextRenderEvent : public qlib::LEvent
{
public:
  gfx::TextImgBufPtr m_pAry;

  ~TextRenderEvent() override
  {
  }

  LCloneableObject *clone() const override {
    return MB_NEW TextRenderEvent(*this);
  }

  qlib::LScriptable *getScrObject() const override {
    return m_pAry.copy();
  }
};


namespace {

/// CSS colour string of a 0xAARRGGBB code, or "" when it is fully transparent
LString cssColor(qlib::quint32 code)
{
  const int a = int((code >> 24) & 0xFF);
  if (a == 0) return LString();
  return LString::format("rgba(%d,%d,%d,%.4f)", int((code >> 16) & 0xFF),
                         int((code >> 8) & 0xFF), int(code & 0xFF), double(a) / 255.0);
}

}  // namespace

void Canvas2DTextRender2::setupStyle(const gfx::TextStyle &style)
{
  m_style = style;
}

/// Render text to the pixel buffer
bool Canvas2DTextRender2::renderText(const qlib::LString &str, gfx::PixelBuffer &buf)
{
  qsys::ScrEventManager *pSEM = qsys::ScrEventManager::getInstance();

  TextRenderEvent ev;
  gfx::TextImgBufPtr pTIB(MB_NEW gfx::TextImgBuf());
  ev.m_pAry = pTIB;
  pTIB->setText(str);
  pTIB->setFont(m_strCSSFont);

  // height of the text box; a renderer drawing RGBA adds the margins
  const int height = (int) ceil(m_dFontSize);
  pTIB->setHeight(height);

  // The style. A renderer drawing an alpha mask only (UXP) ignores it.
  pTIB->setColor(cssColor(m_style.textColor));
  if (m_style.hasOutline()) {
    pTIB->setOutlineColor(cssColor(m_style.outlineColor));
    pTIB->setOutlineWidth(m_style.outlineWidth);
  }
  if (m_style.hasShadow()) {
    pTIB->setShadowColor(cssColor(m_style.shadowColor));
    pTIB->setShadowOffsetX(m_style.shadowOffsetX);
    pTIB->setShadowOffsetY(m_style.shadowOffsetY);
    pTIB->setShadowBlur(m_style.shadowBlur);
  }
  if (m_style.hasBg()) {
    pTIB->setBgColor(cssColor(m_style.bgColor));
    pTIB->setBgPadding(m_style.bgPadding);
    pTIB->setBgRadius(m_style.bgRadius);
  }
  const gfx::TextPad pad = gfx::calcTextPad(m_style);
  pTIB->setPadLeft(pad.left);
  pTIB->setPadRight(pad.right);
  pTIB->setPadTop(pad.top);
  pTIB->setPadBottom(pad.bottom);

  LString category = "renderText";

  pSEM->fireEventScript(category,
                        qsys::ScrEventManager::SEM_EXTND,
                        qsys::ScrEventManager::SEM_OTHER,
                        qlib::invalid_uid, ev);

  copyImage(*pTIB, pad, buf);
  return true;
}

void Canvas2DTextRender2::copyImage(const gfx::PixelBuffer &src, const gfx::TextPad &pad,
                                    gfx::PixelBuffer &buf)
{
  int w = src.getWidth();
  int h = src.getHeight();
  const int nch = (src.getDepth() == 32) ? 4 : 1;
  const QUE_BYTE *psrc = src.data();

  // nothing (or an inconsistent image) came back: an empty image
  if (w <= 0 || h <= 0 || psrc == NULL || src.size() < size_t(w) * size_t(h) * nch) {
    w = h = 0;
  }

  const size_t nsize = size_t(w) * size_t(h) * nch;
  buf.resize(nsize);
  buf.setWidth(w);
  buf.setHeight(h);
  buf.setDepth(nch == 4 ? 32 : 8);

  // the canvas image is top-down; PixelBuffer is bottom-up
  if (nsize > 0) {
    const size_t row = size_t(w) * nch;
    QUE_BYTE *pdst = buf.data();
    for (int j = 0; j < h; ++j)
      std::memcpy(pdst + size_t(h - j - 1) * row, psrc + size_t(j) * row, row);
  }

  // Only an RGBA image has the margins; an alpha mask is the text box itself.
  if (nch == 4) {
    const int bw = w - pad.left - pad.right;
    const int bh = h - pad.top - pad.bottom;
    if (bw > 0 && bh > 0)
      buf.setTextBox(pad.left, pad.bottom, bw, bh);
    else
      buf.setTextBox(0, 0, -1, -1);
  }
  else {
    buf.setTextBox(0, 0, -1, -1);
  }

  MB_DPRINTLN("Canvas2DTextRender2> Text image size: w=%d, h=%d, depth=%d created", w, h,
              buf.getDepth());
}

////////////////////////////////////////////////////////////////////////////////////////

namespace qsys {
  void *createTextRender()
  {
    Canvas2DTextRender2 *pTTR = new Canvas2DTextRender2;
    pTTR->setupFont(12.0, "sans-serif", "normal", "normal");
    //pTTR->setupFont(20.0, "Times New Roman", FONT_STYLE_NORMAL, FONT_WEIGHT_NORMAL);
    return pTTR;
  }

  void destroyTextRender(void *pTR)
  {
    Canvas2DTextRender2 *pTTR = static_cast<Canvas2DTextRender2 *>(pTR);
    delete pTTR;
  }
}

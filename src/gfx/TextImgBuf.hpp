// -*-Mode: C++;-*-
//
// Text image buffer
//

#ifndef GFX_TEXT_IMAGE_BUFFER_HPP_INCLUDED_
#define GFX_TEXT_IMAGE_BUFFER_HPP_INCLUDED_

#include "gfx.hpp"

#include "PixelBuffer.hpp"
#include <qlib/LScrObjects.hpp>
#include <qlib/LByteArray.hpp>
#include <qlib/LVariant.hpp>
#include <qlib/LScrSmartPtr.hpp>
#include <qlib/LTypes.hpp>
#include <qlib/LExceptions.hpp>
#include <qlib/mcutils.hpp>

#include <cstring>

namespace gfx {

  using qlib::LString;
  using qlib::IndexOutOfBoundsException;

  ///
  /// Scriptable pixel buffer for text rendering
  ///
  class GFX_API TextImgBuf : public qlib::LSimpleCopyScrObject, public PixelBuffer
  {
    MC_SCRIPTABLE;
    MC_CLONEABLE;

    typedef PixelBuffer super_t;

  private:
    LString m_text;
    LString m_font;

    // style (see TextImgBuf.qif)
    LString m_color;
    LString m_outlineColor;
    double m_outlineWidth = 0.0;
    LString m_shadowColor;
    double m_shadowOffsetX = 0.0;
    double m_shadowOffsetY = 0.0;
    double m_shadowBlur = 0.0;
    LString m_bgColor;
    double m_bgPadding = 0.0;
    double m_bgRadius = 0.0;

    int m_padLeft = 0;
    int m_padRight = 0;
    int m_padTop = 0;
    int m_padBottom = 0;

  public:
    TextImgBuf()
         : super_t()
    {
    }

    /*
    TextImgBuf(int nsize)
         : super_t(nsize)
    {
    }
*/
    
    TextImgBuf(const TextImgBuf &a)
         : super_t(a), m_text(a.m_text), m_font(a.m_font), m_color(a.m_color),
           m_outlineColor(a.m_outlineColor), m_outlineWidth(a.m_outlineWidth),
           m_shadowColor(a.m_shadowColor), m_shadowOffsetX(a.m_shadowOffsetX),
           m_shadowOffsetY(a.m_shadowOffsetY), m_shadowBlur(a.m_shadowBlur),
           m_bgColor(a.m_bgColor), m_bgPadding(a.m_bgPadding), m_bgRadius(a.m_bgRadius),
           m_padLeft(a.m_padLeft), m_padRight(a.m_padRight), m_padTop(a.m_padTop),
           m_padBottom(a.m_padBottom)
    {
    }

    LString getText() const { return m_text; }
    void setText(const LString &txt) { m_text = txt; }

    LString getFont() const { return m_font; }
    void setFont(const LString &txt) { m_font = txt; }

    LString getColor() const { return m_color; }
    void setColor(const LString &v) { m_color = v; }
    LString getOutlineColor() const { return m_outlineColor; }
    void setOutlineColor(const LString &v) { m_outlineColor = v; }
    double getOutlineWidth() const { return m_outlineWidth; }
    void setOutlineWidth(double v) { m_outlineWidth = v; }
    LString getShadowColor() const { return m_shadowColor; }
    void setShadowColor(const LString &v) { m_shadowColor = v; }
    double getShadowOffsetX() const { return m_shadowOffsetX; }
    void setShadowOffsetX(double v) { m_shadowOffsetX = v; }
    double getShadowOffsetY() const { return m_shadowOffsetY; }
    void setShadowOffsetY(double v) { m_shadowOffsetY = v; }
    double getShadowBlur() const { return m_shadowBlur; }
    void setShadowBlur(double v) { m_shadowBlur = v; }
    LString getBgColor() const { return m_bgColor; }
    void setBgColor(const LString &v) { m_bgColor = v; }
    double getBgPadding() const { return m_bgPadding; }
    void setBgPadding(double v) { m_bgPadding = v; }
    double getBgRadius() const { return m_bgRadius; }
    void setBgRadius(double v) { m_bgRadius = v; }

    int getPadLeft() const { return m_padLeft; }
    void setPadLeft(int v) { m_padLeft = v; }
    int getPadRight() const { return m_padRight; }
    void setPadRight(int v) { m_padRight = v; }
    int getPadTop() const { return m_padTop; }
    void setPadTop(int v) { m_padTop = v; }
    int getPadBottom() const { return m_padBottom; }
    void setPadBottom(int v) { m_padBottom = v; }

    void setAt(int ind, int value)
    {
      QUE_BYTE *pdata = data();
      if (pdata==NULL) {
        MB_THROW(IndexOutOfBoundsException,
                 LString("TextImgBuf setAt() array is null"));
      }
      if (ind>=size()||ind<0) {
        MB_THROW(IndexOutOfBoundsException,
                 LString::format("TextImgBuf setAt() out of index %d", ind));
      }
      pdata[ind] = (QUE_BYTE) value;
    }
    
    int getAt(int ind) const
    {
      const QUE_BYTE *pdata = data();
      if (pdata==NULL) {
        MB_THROW(IndexOutOfBoundsException,
                 LString("TextImgBuf setAt() array is null"));
      }
      if (ind>=size()||ind<0) {
        MB_THROW(IndexOutOfBoundsException,
                 LString::format("TextImgBuf setAt() out of index %d", ind));
      }
      return pdata[ind];
    }

    //////////

    void setAt2D(int x, int y, int value)
    {
      QUE_BYTE *pdata = data();
      if (pdata==NULL) {
        MB_THROW(IndexOutOfBoundsException,
                 LString("TextImgBuf setAt() array is null"));
      }
      size_t ind = x + y*getWidth();
      if (ind>=size()||ind<0) {
        MB_THROW(IndexOutOfBoundsException,
                 LString::format("TextImgBuf setAt() out of index %d", ind));
      }
      pdata[ind] = (QUE_BYTE) value;
    }
    
    int getAt2D(int x, int y) const
    {
      const QUE_BYTE *pdata = data();
      if (pdata==NULL) {
        MB_THROW(IndexOutOfBoundsException,
                 LString("TextImgBuf setAt() array is null"));
      }
      size_t ind = x + y*getWidth();
      if (ind>=size()||ind<0) {
        MB_THROW(IndexOutOfBoundsException,
                 LString::format("TextImgBuf setAt() out of index %d", ind));
      }
      return pdata[ind];
    }

    void setDataFromRGBA(qlib::LByteArrayPtr pSrc)
    {
      if (pSrc.isnull())
        MB_THROW(qlib::NullPointerException,
                 LString("TextImgBuf setDataFromRGBA() src is null"));
      const size_t npix = size();
      if (pSrc->getSize() != npix * 4)
        MB_THROW(IndexOutOfBoundsException,
                 LString::format("TextImgBuf setDataFromRGBA() size mismatch: src=%d, expected=%d",
                                 pSrc->getSize(), npix * 4));
      const QUE_BYTE *src = pSrc->data();
      QUE_BYTE *dst = data();
      for (size_t i = 0; i < npix; ++i) {
        dst[i] = src[i * 4 + 3];  // alpha channel
      }
    }

    /// Store an RGBA image of getWidth() x getHeight() pixels: resizes the
    /// buffer and sets the depth to 32.
    void setDataRGBA(qlib::LByteArrayPtr pSrc)
    {
      if (pSrc.isnull())
        MB_THROW(qlib::NullPointerException,
                 LString("TextImgBuf setDataRGBA() src is null"));
      const int w = getWidth(), h = getHeight();
      if (w < 0 || h < 0)
        MB_THROW(IndexOutOfBoundsException,
                 LString::format("TextImgBuf setDataRGBA() invalid size %dx%d", w, h));
      const size_t nbytes = size_t(w) * size_t(h) * 4;
      if (pSrc->getSize() != nbytes)
        MB_THROW(IndexOutOfBoundsException,
                 LString::format("TextImgBuf setDataRGBA() size mismatch: src=%d, expected=%d",
                                 int(pSrc->getSize()), int(nbytes)));
      resize(nbytes);
      if (nbytes > 0)
        std::memcpy(data(), pSrc->data(), nbytes);
      setDepth(32);
    }

    void dump() const
    {
      for (int y=0; y<getHeight(); ++y) {
        for (int x=0; x<getWidth(); ++x) {
          int val = getAt2D(x, y);
          MB_DPRINT("%02X", val);
        }
        MB_DPRINTLN("");
      }
    }
  };

  typedef qlib::LScrSp<TextImgBuf> TextImgBufPtr;
}

#endif

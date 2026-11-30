// -*-Mode: C++;-*-
//
// Text rendering manager
//

#ifndef GFX_TEXT_RENDER_MANAGER_HPP_
#define GFX_TEXT_RENDER_MANAGER_HPP_

#include "gfx.hpp"

// #include <qlib/MapTable.hpp>
// #include <qlib/LVariant.hpp>
#include <qlib/SingletonBase.hpp>
#include <qlib/LTypes.hpp>

namespace gfx {

using qlib::LString;
class PixelBuffer;
//typedef const unsigned char *PixelBuffer;

///
/// How a text image is drawn: colours and effects around the glyphs.
/// Colours are 0xAARRGGBB codes (gfx::makeRGBACode), already colour-managed.
/// Lengths are in pixels of the text image. A width / blur of 0 or a colour
/// with alpha 0 turns the effect off.
///
/// (This header is included by the UXP build without C++17: keep it C++11.)
///
struct TextStyle
{
  qlib::quint32 textColor;
  qlib::quint32 outlineColor;
  double outlineWidth;
  qlib::quint32 shadowColor;
  double shadowOffsetX;  ///< positive: right
  double shadowOffsetY;  ///< positive: down (as Canvas 2D)
  double shadowBlur;
  qlib::quint32 bgColor;
  double bgPadding;
  double bgRadius;

  TextStyle()
       : textColor(0xFFFFFFFFu), outlineColor(0xFF000000u), outlineWidth(0.0),
         shadowColor(0x00000000u), shadowOffsetX(0.0), shadowOffsetY(0.0),
         shadowBlur(0.0), bgColor(0x00000000u), bgPadding(0.0), bgRadius(0.0)
  {
  }

  bool hasOutline() const { return outlineWidth > 0.0 && (outlineColor >> 24) != 0; }
  bool hasShadow() const { return (shadowColor >> 24) != 0; }
  bool hasBg() const { return (bgColor >> 24) != 0; }

  /// The same style with every length multiplied by scl (HiDPI, export scale)
  TextStyle scaled(double scl) const
  {
    TextStyle r(*this);
    r.outlineWidth *= scl;
    r.shadowOffsetX *= scl;
    r.shadowOffsetY *= scl;
    r.shadowBlur *= scl;
    r.bgPadding *= scl;
    r.bgRadius *= scl;
    return r;
  }

  bool operator==(const TextStyle &a) const
  {
    return textColor == a.textColor && outlineColor == a.outlineColor &&
           outlineWidth == a.outlineWidth && shadowColor == a.shadowColor &&
           shadowOffsetX == a.shadowOffsetX && shadowOffsetY == a.shadowOffsetY &&
           shadowBlur == a.shadowBlur && bgColor == a.bgColor &&
           bgPadding == a.bgPadding && bgRadius == a.bgRadius;
  }
  bool operator!=(const TextStyle &a) const { return !(*this == a); }
};

///
/// Margins around the text box of an image (pixels, integers).
/// top / bottom are as on the screen (top = up).
///
struct TextPad
{
  int left, right, top, bottom;
  TextPad() : left(0), right(0), top(0), bottom(0) {}
};

/// The margins a style needs around the text box: the outline, the spread
/// of the shadow blur (Canvas 2D: sigma = blur / 2, drawn out to 3 sigma)
/// shifted by its offset, and the background box.
GFX_API TextPad calcTextPad(const TextStyle &style);

//
//  Text rendering implementation
//
class GFX_API TextRenderImpl
{
public:
  TextRenderImpl() {}
  virtual ~TextRenderImpl() {}

  virtual bool renderText(const LString &str, PixelBuffer &buf) =0;
  virtual bool setupFont(double fontsize, const LString &fontname,
                         const LString &font_style,
                         const LString &font_wgt) =0;

  /// Style of the following renderText calls. An implementation that draws
  /// only an alpha mask (8 bit) ignores it.
  virtual void setupStyle(const TextStyle &style) {}
};



//
//  Text rendering manager
//
  class GFX_API TextRenderManager : public qlib::SingletonBase<TextRenderManager>
  {
  private:
    TextRenderImpl *m_pImpl;

  public:
    
    ////////////////////////////////////////////
    //
    
    TextRenderManager() : m_pImpl(NULL) {}
    ~TextRenderManager() {}
    
    void setImpl(TextRenderImpl *p)
    {
      m_pImpl = p;
    }

    TextRenderImpl *getImpl() const
    {
      return m_pImpl;
    }

    
    bool setupFont(double fontsize, const LString &fontname,
                   const LString &font_style,
                   const LString &font_wgt) {
      if (m_pImpl==NULL) return false;
      return m_pImpl->setupFont(fontsize, fontname, font_style, font_wgt);
    }

    void setupStyle(const TextStyle &style) {
      if (m_pImpl==NULL) return;
      m_pImpl->setupStyle(style);
    }

    bool renderText(const LString &str, PixelBuffer &buf) {
      if (m_pImpl==NULL) return false;
      return m_pImpl->renderText(str, buf);
    }

  private:
    
  public:
    //////////
    // Initializer/finalizer

    static bool init()
    {
      return qlib::SingletonBase<TextRenderManager>::init();
    }
    
    static void fini()
    {
      qlib::SingletonBase<TextRenderManager>::fini();
    }
  };

}

SINGLETON_BASE_DECL(gfx::TextRenderManager);

#endif

//
//  Text rendering class impl using HTML5 Canvas 2D
//

#ifndef CANVAS2D_TEXT_RENDER2_HPP_INCLUDED__
#define CANVAS2D_TEXT_RENDER2_HPP_INCLUDED__

#include "qsys.hpp"

#include <qlib/LString.hpp>
#include <gfx/TextRenderManager.hpp>
#include <gfx/PixelBuffer.hpp>

#include <boost/shared_ptr.hpp>

namespace qsys {

  using qlib::LString;

  //////////

  class QSYS_API Canvas2DTextRender2 : public gfx::TextRenderImpl
  {
  public:
    Canvas2DTextRender2();

    ~Canvas2DTextRender2() override;

    bool renderText(const LString &str, gfx::PixelBuffer &buf) override;

    virtual void setMouseCursor(int ncursor) {}

    ///////////////////////////////////////////////

  private:

    double m_dFontSize;
    LString m_strFontName;

    /// font descr in CSS font property name
    LString m_strCSSFont;

    gfx::TextStyle m_style;

  public:
    bool setupFont(double fontsize, const LString &fontname,
                   const LString &font_style,
                   const LString &font_wgt) override;

    LString getCSSFont() const { return m_strCSSFont; }

    void setupStyle(const gfx::TextStyle &style) override;
    const gfx::TextStyle &getStyle() const { return m_style; }

    /// Copy the image the renderer returned (top-down, alpha mask or RGBA)
    /// to buf (bottom-up), with the text box inside the margins pad.
    static void copyImage(const gfx::PixelBuffer &src, const gfx::TextPad &pad,
                          gfx::PixelBuffer &buf);

  }; //class Canvas2DTextRender2

}

#endif



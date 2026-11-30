// -*-Mode: C++;-*-
//
// Label/Pixel buffer cache implementation
//

#ifndef GFX_LABEL_CACHE_IMPL_HPP_INCLUDED_
#define GFX_LABEL_CACHE_IMPL_HPP_INCLUDED_

#include "gfx.hpp"

#include <qlib/LString.hpp>
#include <qlib/Vector4D.hpp>
#include "PixelBuffer.hpp"
#include "TextRenderManager.hpp"
#include "AbstractColor.hpp"

namespace gfx {

  using qlib::LString;
  using qlib::Vector4D;
  class DisplayContext;

  ///
  /// Effects drawn around the label text (outline, drop shadow, background
  /// box), as the label renderers' properties give them. Lengths are in
  /// pixels at a pixel scale of 1.
  ///
  struct LabelEffects
  {
    ColorPtr outlineColor;
    double outlineWidth = 0.0;

    bool shadow = false;
    ColorPtr shadowColor;
    double shadowAlpha = 0.5;
    double shadowOffsetX = 2.0;
    double shadowOffsetY = 2.0;  ///< positive: down
    double shadowBlur = 2.0;

    bool bg = false;
    ColorPtr bgColor;
    double bgAlpha = 0.7;
    double bgPadding = 2.0;
    double bgRadius = 3.0;
  };

  class GFX_API LabelCacheImpl
  {
  private:
    struct PixCacheElem
    {
      int m_nID;
      Vector4D pos;
      gfx::PixelBuffer *pPixBuf;
      LString str;

      PixCacheElem(int id, const Vector4D &apos, const LString &astr)
           : m_nID(id), pos(apos), pPixBuf(NULL), str(astr)
      {
      }
    
    };

    typedef std::deque<PixCacheElem> PixBufCache;
    PixBufCache m_data;
    
    double m_dFontSize;
    LString m_strFontName, m_strFontStyle, m_strFontWgt;

    int m_nNextID;

    double m_dScaleFac;

    /// Anchor given to every label image, as a point of the text box
    /// (see PixelBuffer::setAnchorInTextBox)
    float m_anchorX = 0.0f;
    float m_anchorY = 0.0f;

    LabelEffects m_effects;

    /// Style the cached images were drawn with (at pixel scale 1)
    TextStyle m_cacheStyle;
    bool m_bCacheStyleSet = false;
    
  public:
    LabelCacheImpl() : m_nNextID(0), m_dScaleFac(-1.0)
    {
    }
    
    ~LabelCacheImpl()
    {
      invalidateAll();
    }

    void setFont(double fs, const LString &fn, const LString &fsty, const LString &fw);

    /// Point of each label placed at its position (0..1 of the text box,
    /// (0,0) = bottom-left). It does not change the images, so the cache stays.
    void setAnchor(float x, float y)
    {
      m_anchorX = x;
      m_anchorY = y;
    }

    /// Effects around the text. A change redraws the images at the next
    /// draw (the style is part of the cache key).
    void setEffects(const LabelEffects &eff)
    {
      m_effects = eff;
    }

    /// The style of the images for the current colour of pdc (colour-managed
    /// for its scene) and the effects, at pixel scale 1
    TextStyle makeStyle(DisplayContext *pdc) const;

    void setFontSize(double val);
    double getFontSize() const { return m_dFontSize; }
    
    void setFontName(const LString &val);
    LString getFontName() const { return m_strFontName; }
    
    void setFontStyle(const LString &val);
    LString getFontStyle() const { return m_strFontStyle; }
    
    void setFontWgt(const LString &val);
    LString getFontWgt() const { return m_strFontWgt; }

    int addString(const Vector4D &pos, const LString &str);

    bool remove(int id);

    bool isEmpty() const { return m_data.empty(); }

    /// Draw the rendered text image to display (pdc)
    void draw(DisplayContext *pdc);

    /// Invalidate all pixel image data
    void invalidateAll();

  private:
    /// Drop the cached images (keeping the labels)
    void dropImages();

  };  

}

#endif



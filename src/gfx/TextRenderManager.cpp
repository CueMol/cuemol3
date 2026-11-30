// -*-Mode: C++;-*-
//
// Text rendering manager
//
// $Id: TextRenderManager.cpp,v 1.2 2009/12/01 15:18:11 rishitani Exp $

#include <common.h>

#include "TextRenderManager.hpp"

#include <cmath>
//#include "SColor.hpp"

SINGLETON_BASE_IMPL(gfx::TextRenderManager);

using namespace gfx;


namespace {
inline double dmax(double a, double b)
{
  return a > b ? a : b;
}

int ceilPos(double v)
{
  return v > 0.0 ? int(std::ceil(v - 1.0e-6)) : 0;
}
}  // namespace

TextPad gfx::calcTextPad(const TextStyle &style)
{
  double left = 0.0, right = 0.0, top = 0.0, bottom = 0.0;

  // The outline reaches outlineWidth outside the glyphs; the shadow is cast
  // by the glyphs with their outline.
  const double ow = style.hasOutline() ? style.outlineWidth : 0.0;
  left = right = top = bottom = ow;

  if (style.hasShadow()) {
    const double spread = 1.5 * dmax(0.0, style.shadowBlur);
    const double ox = style.shadowOffsetX, oy = style.shadowOffsetY;
    left = dmax(left, ow + spread - ox);
    right = dmax(right, ow + spread + ox);
    // Canvas 2D: a positive offset y moves the shadow down
    top = dmax(top, ow + spread - oy);
    bottom = dmax(bottom, ow + spread + oy);
  }

  if (style.hasBg()) {
    const double bp = dmax(0.0, style.bgPadding);
    left = dmax(left, bp);
    right = dmax(right, bp);
    top = dmax(top, bp);
    bottom = dmax(bottom, bp);
  }

  TextPad pad;
  pad.left = ceilPos(left);
  pad.right = ceilPos(right);
  pad.top = ceilPos(top);
  pad.bottom = ceilPos(bottom);
  return pad;
}

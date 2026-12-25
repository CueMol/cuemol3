// -*-Mode: C++;-*-
//
// Slab cap of the renderers that draw atoms and bonds as impostor spheres
// and cylinders (cpk, ballstick, tracestick)
//

#ifndef MOLVIS_ATOM_CLIP_CAP_HPP_INCLUDED
#define MOLVIS_ATOM_CLIP_CAP_HPP_INCLUDED

#include "molvis.hpp"

#include <gfx/ClipCapPrim.hpp>
#include <gfx/DisplayContext.hpp>
#include <gfx/SolidColor.hpp>
#include <qsys/Renderer.hpp>
#include <qsys/Scene.hpp>

namespace molvis {

/// The clip_cap_mode / clip_cap_color settings of one renderer and the draw
/// of its cap. Where the slab front plane cuts a sphere or a cylinder, the
/// impostor primitive paints its section on the plane (drawClipCap of the
/// gfx impostor prims); no stencil count is needed, since the section of a
/// sphere or a cylinder is known in closed form.
class AtomClipCap
{
public:
  /// clip_cap_mode (gfx::ClipCapPrim::MODE_*): MODE_SURFACE paints the
  /// colours of the atoms
  int m_nMode = gfx::ClipCapPrim::MODE_SURFACE;

  /// clip_cap_color: the colour of MODE_SOLID
  gfx::ColorPtr m_pColor = gfx::ColorPtr(gfx::SolidColor::createRGB(1.0, 1.0, 1.0));

  /// The cap is on for pRend: the scene switch (clip_cap) is on and the
  /// renderer's mode is not off. Depends on no display context, so the
  /// screen and the export share it.
  bool isOn(const qsys::Renderer *pRend) const
  {
    if (m_nMode == gfx::ClipCapPrim::MODE_OFF) return false;
    qsys::ScenePtr pScene = pRend->getScene();
    return !pScene.isnull() && pScene->isClipCap();
  }

  /// The cap is drawn in this draw of pdc (the pick pass included: the cap
  /// picks the atom or bond whose section it is)
  bool isDraw(gfx::DisplayContext *pdc, const qsys::Renderer *pRend) const
  {
    return gfx::ClipCapPrim::isCapDraw(pdc, true) && isOn(pRend);
  }

  /// The cap of the renderer's clip plane is on: by the mode alone,
  /// whatever the scene's slab cap switch says
  bool isPlaneOn(const qsys::Renderer *pRend) const
  {
    return m_nMode != gfx::ClipCapPrim::MODE_OFF && !pRend->getClipPlanes().empty();
  }

  /// Draw the caps of prim (one of the gfx impostor prims): the slab cap
  /// and the cap of the renderer's clip plane, each where it is on. Call it
  /// after the body of prim is drawn, in every pass.
  template <class Prim>
  void drawCaps(gfx::DisplayContext *pdc, const qsys::Renderer *pRend, Prim &prim) const
  {
    if (!gfx::ClipCapPrim::isCapDraw(pdc, true)) return;
    const bool bSlab = isOn(pRend), bPlane = isPlaneOn(pRend);
    if (!bSlab && !bPlane) return;
    const bool bSolid = (m_nMode == gfx::ClipCapPrim::MODE_SOLID);
    float rgb[3] = {1.0f, 1.0f, 1.0f};
    if (bSolid) pdc->getDevRGBColor(m_pColor, rgb[0], rgb[1], rgb[2]);
    if (bSlab) prim.drawClipCap(pdc, bSolid, rgb);
    if (bPlane) prim.drawClipCap(pdc, bSolid, rgb, true);
  }

  /// The export of a file context that draws the cap itself (umbreon): mark
  /// the spheres and cylinders of the section being displayed as capped
  void exportCap(gfx::DisplayContext *pdc, const qsys::Renderer *pRend) const
  {
    if (!gfx::ClipCapPrim::exportTargets(pdc, isOn(pRend), isPlaneOn(pRend))) return;
    pdc->setClipCapPrims(m_nMode == gfx::ClipCapPrim::MODE_SOLID, m_pColor->getCode());
  }

  /// A setting changed: redraw the scene
  static void redraw(const qsys::Renderer *pRend)
  {
    qsys::ScenePtr pScene = pRend->getScene();
    if (!pScene.isnull()) pScene->setUpdateFlag();
  }
};

}  // namespace molvis

#endif

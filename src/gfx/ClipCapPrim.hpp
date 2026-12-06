// -*-Mode: C++;-*-
//
// Cap of a closed surface cut by the slab front plane (the projection near
// plane): the cap shape is a stencil parity count of the surface, painted
// as a quad just behind the plane.
//

#ifndef GFX_CLIP_CAP_PRIM_HPP_INCLUDED
#define GFX_CLIP_CAP_PRIM_HPP_INCLUDED

#include "gfx.hpp"
#include "TrigGpuPrim.hpp"

#include <qlib/Matrix4D.hpp>

namespace gfx {

class DisplayContext;

/// Draws the cap of one renderer. Usage, before the renderer draws its
/// surface normally:
///
///   if (ClipCapPrim::isCapDraw(pdc)) {
///     m_cap.beginCount(pdc);
///     ... draw the closed surface mesh (any shader) ...
///     m_cap.endCount(pdc);
///     m_cap.paintSolid(pdc, devcode);
///   }
///
/// Count: the mesh goes into the stencil only (no colour, no depth, no depth
/// test, no culling), inverting one bit per fragment. GL clips the part in
/// front of the near plane, so the bit ends up set where the near plane
/// point of the pixel is inside the solid. The winding of the triangles does
/// not matter; the mesh has to be closed.
///
/// Paint: a quad just behind the near plane, facing the viewer, where the
/// bit is set. It writes colour, depth, normal and material as any lit
/// triangle, so what lies inside the solid is hidden behind the cap.
class GFX_API ClipCapPrim
{
public:
    /// How a renderer paints its cap (the clip_cap_mode property values)
    enum {
      /// one colour
      MODE_SOLID = 0,
      /// no cap on this renderer
      MODE_OFF = 1,
    };

    /// NDC depth offset of the cap behind the near plane. gtao_frag.glsl
    /// recognizes a cap pixel by this depth (CAP_DEPTH_MAX there).
    static constexpr double NDC_OFFSET = 1.0e-4;

    /// True when the cap passes run in this draw: the context has the cap
    /// passes (a stencil buffer), and it is not the pick pass (an
    /// integer target), the probe bake (the cap would be baked in as an
    /// occluder), the edge pass (display() runs a second time for the
    /// surface itself) or a file context.
    static bool isCapDraw(DisplayContext *pdc);

    /// Projection for the count pass: the far plane pushed away while the
    /// near plane and the x / y mapping stay. A solid reaching beyond the
    /// far plane would otherwise break the parity.
    static qlib::Matrix4D countProjMat(const qlib::Matrix4D &proj);

    /// Eye coordinates of the NDC point (x, y) on the cap plane
    static qlib::Vector4D capPlanePoint(const qlib::Matrix4D &proj, double x, double y);

    void beginCount(DisplayContext *pdc);
    void endCount(DisplayContext *pdc);

    /// Paint the cap in one colour and return to normal drawing. The caller
    /// restores its own face culling afterwards.
    void paintSolid(DisplayContext *pdc, quint32 devcode);

    void invalidate() { m_quad.invalidate(); }

private:
    TrigGpuPrim m_quad;
    qlib::Matrix4D m_proj;
};

}  // namespace gfx

#endif

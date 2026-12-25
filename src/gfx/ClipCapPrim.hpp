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
#include "ClipPlane.hpp"

#include <qlib/Box3D.hpp>
#include <qlib/Matrix4D.hpp>

#include <functional>
#include <vector>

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
      /// coloured like the surface (paintGrid())
      MODE_SURFACE = 2,
    };

    /// Colours of the grid points of paintGrid(): cols[i] is the device
    /// colour code at pts[i], given in the coordinates the caller draws its
    /// mesh in (the model-view matrix at the paintGrid() call).
    typedef std::function<void (const std::vector<qlib::Vector4D> &pts,
                                std::vector<quint32> &cols)> GridColorFn;

    /// Least grid spacing a renderer accepts (angstrom); a smaller value is
    /// refused when it is set (clip_cap_grid)
    static constexpr double GRID_MIN_SPACING = 0.1;

    /// The grid is never finer than this many pixels: a finer grid looks the
    /// same and only costs time, so the spacing is raised to it
    static constexpr double GRID_MIN_PIXELS = 2.0;

    /// Most grid points per side, a safeguard for very large images (an
    /// image over about 2000 pixels wide whose surface fills it); the
    /// spacing grows to stay within it
    static constexpr int GRID_MAX = 1024;

    /// NDC depth offset of the cap behind the near plane. gtao_frag.glsl
    /// recognizes a cap pixel by a depth below 1e-4; the sphere and
    /// cylinder caps lie behind this one (clip_cap_inc.glsl).
    static constexpr double NDC_OFFSET = 1.0e-4;

    /// NDC depth offset of the caps of the ring plates of ballstick: behind
    /// the sphere and cylinder caps (the atoms and bonds cover the plate
    /// edges), and still a cap pixel for gtao_frag.glsl (window depth 9.5e-5)
    static constexpr double NDC_OFFSET_BACK = 1.9e-4;

    /// True when the cap passes run in this draw: the context has the cap
    /// passes (a stencil buffer), and it is not the probe bake (the cap
    /// would be baked in as an occluder), the edge pass (display() runs a
    /// second time for the surface itself) or a file context. The pick pass
    /// counts only when bPick: a renderer that takes part in the pick draws
    /// its cap there too (TrigGpuPrim::setPickOccluder), so that a click on
    /// the cap does not pick what lies inside the solid.
    static bool isCapDraw(DisplayContext *pdc, bool bPick = false);

    /// Export of the caps to a file context that draws them itself
    /// (umbreon): tell the context which caps the renderer has on -- the slab
    /// cap (bSlabOn: the scene switch and the renderer's mode) and the cap of
    /// its clip plane (bPlaneOn: the mode and a plane) -- and return true
    /// when the context takes one of them, so the renderer describes its
    /// solid and paint. The solid is passed once for both.
    static bool exportTargets(DisplayContext *pdc, bool bSlabOn, bool bPlaneOn);

    /// Draw prim (the counted mesh) in the count pass, between beginCount()
    /// and endCount(): no edge lines, and in the pick pass with the occluder
    /// program, which discards no fragment.
    static void drawCount(DisplayContext *pdc, TrigGpuPrim &prim);

    /// Projection for the count pass: the far plane pushed away while the
    /// near plane and the x / y mapping stay. A solid reaching beyond the
    /// far plane would otherwise break the parity.
    static qlib::Matrix4D countProjMat(const qlib::Matrix4D &proj);

    /// Eye coordinates of the NDC point (x, y) on the cap plane
    static qlib::Vector4D capPlanePoint(const qlib::Matrix4D &proj, double x, double y,
                                        double ndcOffset = NDC_OFFSET);

    /// bWinding counts the winding (DisplayContext::CAP_COUNT_WINDING) for
    /// a mesh of overlapping closed parts with consistently oriented faces;
    /// the default inverts one bit (the faces may run either way)
    void beginCount(DisplayContext *pdc, bool bWinding = false);
    void endCount(DisplayContext *pdc);

    /// Paint the cap in one colour and return to normal drawing. The caller
    /// restores its own face culling afterwards. ndcOffset places the cap
    /// behind the near plane (NDC_OFFSET or NDC_OFFSET_BACK).
    void paintSolid(DisplayContext *pdc, quint32 devcode, double ndcOffset = NDC_OFFSET);

    /// Paint the cap like the surface and return to normal drawing: a
    /// regular grid on the cap plane (spacing in angstrom) with a colour per
    /// grid point from fn. The grid covers the part of the screen where box
    /// (the bounds of the counted mesh, in the coordinates of the caller's
    /// mesh) meets the cap plane; nothing is drawn when the box does not
    /// reach the plane. The cap shape is still the stencil's; the grid does
    /// not follow it. The spacing is raised to GRID_MIN_PIXELS on the screen
    /// (finer would not show). The points sit at multiples of the spacing in
    /// eye coordinates, so the AA jitter of the projection does not move
    /// them, and the grid is kept until the view or the spacing changes or
    /// invalidateGrid() is called.
    void paintGrid(DisplayContext *pdc, double spacing, const qlib::Box3D &box,
                   const GridColorFn &fn);

    ////////////////////////////////////////////////////////////
    // Cap of a clip plane of the renderer (DisplayContext::setClipPlanes).
    // The same count and paint, on a plane fixed to the renderer instead of
    // the near plane:
    //
    //   m_planeCap.beginPlaneCount(pdc);
    //   ... draw the closed surface mesh ...
    //   m_planeCap.endCount(pdc);
    //   m_planeCap.paintPlaneSolid(pdc, devcode, plane, box);
    //
    // The count keeps the fragments behind the plane along the view ray
    // (DisplayContext::CPM_COUNT), so the stencil says whether the plane
    // point of the pixel is inside the solid whichever way the plane faces.
    // The paint is a quad on the plane, drawn with the caller's model-view
    // matrix and the ordinary depth test, not cut by the plane itself.
    // A renderer keeps one ClipCapPrim for this, apart from the one of its
    // slab cap: the two cache different grids.

    void beginPlaneCount(DisplayContext *pdc, bool bWinding = false);

    /// Paint the cap of the plane in one colour and return to normal
    /// drawing. plane and box (the bounds of the counted mesh) are in the
    /// renderer's local coordinates, which the model-view matrix must be at
    /// when this is called. Nothing is painted when the box does not reach
    /// the plane or is empty.
    void paintPlaneSolid(DisplayContext *pdc, quint32 devcode, const ClipPlane &plane,
                         const qlib::Box3D &box);

    /// Paint the cap of the plane like the surface: a grid on the plane
    /// over the section of the box, a colour per point from fn (points in
    /// the local coordinates). The plane is fixed to the renderer, so the
    /// grid does not depend on the view: it is kept until the plane, the
    /// spacing or the box changes or invalidateGrid() is called.
    void paintPlaneGrid(DisplayContext *pdc, double spacing, const ClipPlane &plane,
                        const qlib::Box3D &box, const GridColorFn &fn);

    /// The colours of the surface changed: compute the grid again
    void invalidateGrid() { m_bGridValid = false; }

    void invalidate()
    {
        m_quad.invalidate();
        m_grid.invalidate();
        m_bGridValid = false;
    }

private:
    TrigGpuPrim m_quad;
    qlib::Matrix4D m_proj;

    /// grid of paintGrid() and what it was computed for
    TrigGpuPrim m_grid;
    bool m_bGridValid = false;
    qlib::Matrix4D m_gridMV;
    double m_gridZ = 0.0, m_gridSp = 0.0;
    int m_gridI0 = 0, m_gridJ0 = 0, m_gridNx = 0, m_gridNy = 0;
    /// plane of the grid of paintPlaneGrid()
    ClipPlane m_gridPlane;

    /// Frame on a plane: p + a u + b v, with the range of (a, b) that covers
    /// the section of a box. false: the box does not reach the plane.
    struct PlaneFrame {
        qlib::Vector4D u, v;
        double a0, a1, b0, b1;
    };
    static bool planeFrame(const ClipPlane &plane, const qlib::Box3D &box, PlaneFrame &fr);

    /// leave the cap passes: normal GL state, the planes cutting again
    static void endPaint(DisplayContext *pdc);
};

}  // namespace gfx

#endif

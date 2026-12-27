// -*-Mode: C++;-*-
//
// Cap of a closed surface cut by the slab front plane
//

#include <common.h>

#include "ClipCapPrim.hpp"
#include "DisplayContext.hpp"

#include <algorithm>
#include <cmath>

namespace gfx {

using qlib::Matrix4D;
using qlib::Vector4D;

bool ClipCapPrim::isCapDraw(DisplayContext *pdc, bool bPick)
{
    return pdc->hasClipCapPass() && !pdc->isFile() && (bPick || !pdc->isPickDraw()) &&
           !pdc->isOccluderPass() && !pdc->isEdgeSection();
}

bool ClipCapPrim::exportTargets(DisplayContext *pdc, bool bSlabOn, bool bPlaneOn)
{
    const bool bSlab = bSlabOn && pdc->hasClipCapSolid();
    const bool bPlane = bPlaneOn && pdc->hasClipPlaneCap();
    if (!bSlab && !bPlane) return false;
    pdc->setClipCapTargets(bSlab, bPlane);
    return true;
}

void ClipCapPrim::drawCount(DisplayContext *pdc, TrigGpuPrim &prim)
{
    const int nElt = prim.getEdgeLineType();
    const bool bOccl = prim.isPickOccluder();
    prim.setEdgeLineType(DisplayContext::ELT_NONE);
    prim.setPickOccluder(true);
    prim.draw(pdc);
    prim.setPickOccluder(bOccl);
    prim.setEdgeLineType(nElt);
}

Matrix4D ClipCapPrim::countProjMat(const Matrix4D &proj)
{
    // z' = k (z + w) - w: z' = -w where z = -w (the near plane stays), and
    // z' reaches w only at z = (2/k - 1) w, far behind the far plane.
    const double k = 1.0e-3;
    Matrix4D m = proj;
    for (int j = 1; j <= 4; ++j)
        m.aij(3, j) = k * proj.aij(3, j) + (k - 1.0) * proj.aij(4, j);
    return m;
}

Vector4D ClipCapPrim::capPlanePoint(const Matrix4D &proj, double x, double y, double ndcOffset)
{
    Vector4D v(x, y, -1.0 + ndcOffset, 1.0);
    proj.invert().xform4D(v);
    return Vector4D(v.x() / v.w(), v.y() / v.w(), v.z() / v.w());
}

void ClipCapPrim::beginCount(DisplayContext *pdc, bool bWinding)
{
    m_proj = pdc->getProjMat();
    // Count into a cleared stencil: no colour, no depth, no culling (a
    // count draws both faces).
    pdc->clearStencil();
    pdc->setRenderState(pdc->getRenderState()
                          .withStencil(bWinding ? RenderState::STENCIL_COUNT_WINDING
                                                : RenderState::STENCIL_COUNT)
                          .withDepthWrite(false)
                          .withDepthTest(false)
                          .withCull(false));
    pdc->setProjMat(countProjMat(m_proj));
    // The slab cap counts the uncut solid: is the near plane point inside
    // it? The clip planes of the renderer cut the cap when it is painted.
    pdc->setClipPlaneMode(DisplayContext::CPM_OFF);
}

void ClipCapPrim::beginPlaneCount(DisplayContext *pdc, bool bWinding)
{
    m_proj = pdc->getProjMat();
    // Count into a cleared stencil: no colour, no depth, no culling (a
    // count draws both faces).
    pdc->clearStencil();
    pdc->setRenderState(pdc->getRenderState()
                          .withStencil(bWinding ? RenderState::STENCIL_COUNT_WINDING
                                                : RenderState::STENCIL_COUNT)
                          .withDepthWrite(false)
                          .withDepthTest(false)
                          .withCull(false));
    pdc->setProjMat(countProjMat(m_proj));
    pdc->setClipPlaneMode(DisplayContext::CPM_COUNT);
}

void ClipCapPrim::endPaint(DisplayContext *pdc)
{
    // Back to normal drawing. Culling stays off; the renderer sets it.
    pdc->setRenderState(
        pdc->getRenderState().withStencil(RenderState::STENCIL_OFF).withDepthWrite(true).withDepthTest(true));
    pdc->setClipPlaneMode(DisplayContext::CPM_CUT);
}

bool ClipCapPrim::planeFrame(const ClipPlane &plane, const qlib::Box3D &box, PlaneFrame &fr)
{
    const Vector4D &n = plane.normal;
    // u: perpendicular to n, from the axis n is least along
    const double ax = std::fabs(n.x()), ay = std::fabs(n.y()), az = std::fabs(n.z());
    const Vector4D e = (ax <= ay && ax <= az) ? Vector4D(1, 0, 0)
                                              : (ay <= az ? Vector4D(0, 1, 0) : Vector4D(0, 0, 1));
    Vector4D u = n.cross(e);
    u = u.scale(1.0 / u.length());
    const Vector4D v = n.cross(u);
    fr.u = u;
    fr.v = v;

    // The quad has to stay about the size of the solid: the fog coordinate
    // of a vertex is |eye z|, which does not interpolate across a quad that
    // reaches behind the eye.
    if (box.isEmpty()) return false;

    double d0 = 1e300, d1 = -1e300;
    fr.a0 = fr.b0 = 1e300;
    fr.a1 = fr.b1 = -1e300;
    for (int c = 0; c < 8; ++c) {
        const Vector4D r = Vector4D((c & 1) ? box.vend.x() : box.vstart.x(),
                                    (c & 2) ? box.vend.y() : box.vstart.y(),
                                    (c & 4) ? box.vend.z() : box.vstart.z()) - plane.point;
        const double d = r.x() * n.x() + r.y() * n.y() + r.z() * n.z();
        const double a = r.x() * u.x() + r.y() * u.y() + r.z() * u.z();
        const double b = r.x() * v.x() + r.y() * v.y() + r.z() * v.z();
        d0 = std::min(d0, d);
        d1 = std::max(d1, d);
        fr.a0 = std::min(fr.a0, a);
        fr.a1 = std::max(fr.a1, a);
        fr.b0 = std::min(fr.b0, b);
        fr.b1 = std::max(fr.b1, b);
    }
    // the box lies on one side of the plane: no section
    return d0 <= 0.0 && d1 >= 0.0;
}

void ClipCapPrim::paintPlaneSolid(DisplayContext *pdc, quint32 devcode, const ClipPlane &plane,
                                  const qlib::Box3D &box)
{
    PlaneFrame fr;
    if (!planeFrame(plane, box, fr)) {
        endPaint(pdc);
        return;
    }
    if (!m_quad.isValid()) {
        if (!m_quad.init(pdc)) {
            endPaint(pdc);
            return;
        }
        m_quad.setPolygonMode(DisplayContext::POLY_FILL);
        m_quad.setPickOccluder(true);
        m_quad.alloc(pdc, 4, 2);
        m_quad.setFace(0, 0, 1, 2);
        m_quad.setFace(1, 0, 2, 3);
    }

    // The cut face looks out of the kept side: its normal is -normal.
    const Vector4D nrm = plane.normal.scale(-1.0);
    const double ca[4] = {fr.a0, fr.a1, fr.a1, fr.a0};
    const double cb[4] = {fr.b0, fr.b0, fr.b1, fr.b1};
    for (int i = 0; i < 4; ++i) {
        m_quad.setVertex(i, plane.point + fr.u.scale(ca[i]) + fr.v.scale(cb[i]));
        m_quad.setNormal(i, nrm);
        m_quad.setColor(i, devcode);
    }
    m_quad.setUpdated(true);

    // the plane must not cut its own cap
    pdc->setClipPlaneMode(DisplayContext::CPM_OFF);
    pdc->setRenderState(
        pdc->getRenderState().withStencil(RenderState::STENCIL_PAINT).withDepthWrite(true).withDepthTest(true));
    m_quad.setEdgeLineType(DisplayContext::ELT_NONE);
    m_quad.draw(pdc);
    endPaint(pdc);
}

void ClipCapPrim::paintPlaneGrid(DisplayContext *pdc, double spacing, const ClipPlane &plane,
                                 const qlib::Box3D &box, const GridColorFn &fn)
{
    PlaneFrame fr;
    if (!planeFrame(plane, box, fr)) {
        endPaint(pdc);
        return;
    }

    double sp = std::max(spacing, GRID_MIN_SPACING);
    const double ext = std::max(fr.a1 - fr.a0, fr.b1 - fr.b0);
    if (ext / sp > double(GRID_MAX - 4))
        sp = ext / double(GRID_MAX - 4);

    const int i0 = (int) std::floor(fr.a0 / sp), i1 = (int) std::ceil(fr.a1 / sp);
    const int j0 = (int) std::floor(fr.b0 / sp), j1 = (int) std::ceil(fr.b1 / sp);
    const int nx = i1 - i0 + 1, ny = j1 - j0 + 1;

    const bool bSame = m_bGridValid && m_grid.isValid() && sp == m_gridSp && i0 == m_gridI0 &&
                       j0 == m_gridJ0 && nx == m_gridNx && ny == m_gridNy &&
                       plane.normal.equals(m_gridPlane.normal) &&
                       plane.point.equals(m_gridPlane.point);
    if (!bSame) {
        if (!m_grid.isValid() || nx * ny != m_grid.getVertexSize()) {
            m_grid.invalidate();
            if (!m_grid.init(pdc)) {
                endPaint(pdc);
                return;
            }
            m_grid.setPolygonMode(DisplayContext::POLY_FILL);
            m_grid.setPickOccluder(true);
            m_grid.alloc(pdc, nx * ny, (nx - 1) * (ny - 1) * 2);
        }

        const Vector4D nrm = plane.normal.scale(-1.0);
        std::vector<Vector4D> pts(size_t(nx) * ny);
        for (int j = 0; j < ny; ++j)
            for (int i = 0; i < nx; ++i) {
                const Vector4D w =
                    plane.point + fr.u.scale((i0 + i) * sp) + fr.v.scale((j0 + j) * sp);
                m_grid.setVertex(j * nx + i, w);
                m_grid.setNormal(j * nx + i, nrm);
                pts[size_t(j) * nx + i] = w;
            }

        std::vector<quint32> cols(pts.size(), 0xFFFFFFFFu);
        fn(pts, cols);
        for (size_t k = 0; k < cols.size(); ++k)
            m_grid.setColor((int) k, cols[k]);

        int f = 0;
        for (int j = 0; j + 1 < ny; ++j)
            for (int i = 0; i + 1 < nx; ++i) {
                const int a = j * nx + i, b = a + 1, c2 = a + nx, d = c2 + 1;
                m_grid.setFace(f++, a, b, d);
                m_grid.setFace(f++, a, d, c2);
            }
        m_grid.setUpdated(true);

        m_bGridValid = true;
        m_gridSp = sp;
        m_gridI0 = i0;
        m_gridJ0 = j0;
        m_gridNx = nx;
        m_gridNy = ny;
        m_gridPlane = plane;
    }

    pdc->setClipPlaneMode(DisplayContext::CPM_OFF);
    pdc->setRenderState(
        pdc->getRenderState().withStencil(RenderState::STENCIL_PAINT).withDepthWrite(true).withDepthTest(true));
    m_grid.setEdgeLineType(DisplayContext::ELT_NONE);
    m_grid.draw(pdc);
    endPaint(pdc);
}

void ClipCapPrim::endCount(DisplayContext *pdc)
{
    pdc->setProjMat(m_proj);
}

void ClipCapPrim::paintSolid(DisplayContext *pdc, quint32 devcode, double ndcOffset)
{
    if (!m_quad.isValid()) {
        if (!m_quad.init(pdc)) {
            endPaint(pdc);
            return;
        }
        m_quad.setPolygonMode(DisplayContext::POLY_FILL);
        m_quad.setPickOccluder(true);
        m_quad.alloc(pdc, 4, 2);
        m_quad.setFace(0, 0, 1, 2);
        m_quad.setFace(1, 0, 2, 3);
    }

    // The quad covers the screen, in eye coordinates (the projection moves
    // with the zoom, the slab and the AA jitter, so it is set every draw).
    static const double cx[4] = {-1.0, 1.0, 1.0, -1.0};
    static const double cy[4] = {-1.0, -1.0, 1.0, 1.0};
    for (int i = 0; i < 4; ++i) {
        m_quad.setVertex(i, capPlanePoint(m_proj, cx[i], cy[i], ndcOffset));
        m_quad.setNormal(i, Vector4D(0.0, 0.0, 1.0));
        m_quad.setColor(i, devcode);
    }
    m_quad.setUpdated(true);

    // the clip planes of the renderer cut the slab cap
    pdc->setClipPlaneMode(DisplayContext::CPM_CUT);
    pdc->setRenderState(
        pdc->getRenderState().withStencil(RenderState::STENCIL_PAINT).withDepthWrite(true).withDepthTest(true));
    pdc->pushMatrix();
    pdc->loadMatrix(Matrix4D());
    m_quad.setEdgeLineType(DisplayContext::ELT_NONE);
    m_quad.draw(pdc);
    pdc->popMatrix();
    endPaint(pdc);
}

void ClipCapPrim::paintGrid(DisplayContext *pdc, double spacing, const qlib::Box3D &box,
                            const GridColorFn &fn)
{
    // The screen rectangle on the cap plane (constant eye z, so the rectangle
    // is exact in a perspective view too)
    const Vector4D p0 = capPlanePoint(m_proj, -1.0, -1.0);
    const Vector4D p1 = capPlanePoint(m_proj, 1.0, 1.0);
    const double z = p0.z();
    double xmin = std::min(p0.x(), p1.x()), xmax = std::max(p0.x(), p1.x());
    double ymin = std::min(p0.y(), p1.y()), ymax = std::max(p0.y(), p1.y());
    const double pxw = (xmax - xmin) / std::max(1.0, pdc->getViewport().z());

    // Narrow it to the box: the section of the box by the cap plane lies
    // within the eye x / y bounds of its corners
    const Matrix4D mv = pdc->getModelViewMat();
    if (!box.isEmpty()) {
        double bx0 = 1e300, bx1 = -1e300, by0 = 1e300, by1 = -1e300, bz0 = 1e300, bz1 = -1e300;
        for (int c = 0; c < 8; ++c) {
            Vector4D v((c & 1) ? box.vend.x() : box.vstart.x(),
                       (c & 2) ? box.vend.y() : box.vstart.y(),
                       (c & 4) ? box.vend.z() : box.vstart.z(), 1.0);
            mv.xform4D(v);
            bx0 = std::min(bx0, v.x());
            bx1 = std::max(bx1, v.x());
            by0 = std::min(by0, v.y());
            by1 = std::max(by1, v.y());
            bz0 = std::min(bz0, v.z());
            bz1 = std::max(bz1, v.z());
        }
        if (z < bz0 || z > bz1) {
            // the box does not reach the cap plane: no cap
            endPaint(pdc);
            return;
        }
        xmin = std::max(xmin, bx0);
        xmax = std::min(xmax, bx1);
        ymin = std::max(ymin, by0);
        ymax = std::min(ymax, by1);
        if (xmin > xmax || ymin > ymax) {
            endPaint(pdc);
            return;
        }
    }

    // The spacing asked for, but not finer than the screen shows
    double sp = std::max(spacing, GRID_MIN_SPACING);
    sp = std::max(sp, GRID_MIN_PIXELS * pxw);
    const double ext = std::max(xmax - xmin, ymax - ymin);
    if (ext / sp > double(GRID_MAX - 4))
        sp = ext / double(GRID_MAX - 4);

    const int i0 = (int) std::floor(xmin / sp);
    const int i1 = (int) std::ceil(xmax / sp);
    const int j0 = (int) std::floor(ymin / sp);
    const int j1 = (int) std::ceil(ymax / sp);

    // The grid built last time is kept while it still covers the range (the
    // AA jitter moves the screen rectangle by a fraction of a pixel)
    const bool bSame = m_bGridValid && m_grid.isValid() && sp == m_gridSp &&
                       i0 >= m_gridI0 && j0 >= m_gridJ0 && i1 <= m_gridI0 + m_gridNx - 1 &&
                       j1 <= m_gridJ0 + m_gridNy - 1 && std::fabs(z - m_gridZ) < 1.0e-9 &&
                       mv.equals(m_gridMV, 1.0e-12);

    if (!bSame) {
        // one cell of margin on each side
        const int gi0 = i0 - 1, gj0 = j0 - 1;
        const int nx = i1 - i0 + 3, ny = j1 - j0 + 3;
        if (!m_grid.isValid() || nx * ny != m_grid.getVertexSize()) {
            m_grid.invalidate();
            if (!m_grid.init(pdc)) {
                endPaint(pdc);
                return;
            }
            m_grid.setPolygonMode(DisplayContext::POLY_FILL);
            m_grid.setPickOccluder(true);
            m_grid.alloc(pdc, nx * ny, (nx - 1) * (ny - 1) * 2);
        }

        // grid points in eye coordinates, and in the caller's coordinates
        const Matrix4D inv = mv.invert();
        std::vector<Vector4D> pts(size_t(nx) * ny);
        for (int j = 0; j < ny; ++j)
            for (int i = 0; i < nx; ++i) {
                const Vector4D e((gi0 + i) * sp, (gj0 + j) * sp, z);
                m_grid.setVertex(j * nx + i, e);
                m_grid.setNormal(j * nx + i, Vector4D(0.0, 0.0, 1.0));
                Vector4D w(e.x(), e.y(), e.z(), 1.0);
                inv.xform4D(w);
                pts[size_t(j) * nx + i] = Vector4D(w.x(), w.y(), w.z());
            }

        std::vector<quint32> cols(pts.size(), 0xFFFFFFFFu);
        fn(pts, cols);
        for (size_t k = 0; k < cols.size(); ++k)
            m_grid.setColor((int) k, cols[k]);

        int f = 0;
        for (int j = 0; j + 1 < ny; ++j)
            for (int i = 0; i + 1 < nx; ++i) {
                const int a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
                m_grid.setFace(f++, a, b, d);
                m_grid.setFace(f++, a, d, c);
            }
        m_grid.setUpdated(true);

        m_bGridValid = true;
        m_gridMV = mv;
        m_gridZ = z;
        m_gridSp = sp;
        m_gridI0 = gi0;
        m_gridJ0 = gj0;
        m_gridNx = nx;
        m_gridNy = ny;
    }

    // the clip planes of the renderer cut the slab cap
    pdc->setClipPlaneMode(DisplayContext::CPM_CUT);
    pdc->setRenderState(
        pdc->getRenderState().withStencil(RenderState::STENCIL_PAINT).withDepthWrite(true).withDepthTest(true));
    pdc->pushMatrix();
    pdc->loadMatrix(Matrix4D());
    m_grid.setEdgeLineType(DisplayContext::ELT_NONE);
    m_grid.draw(pdc);
    pdc->popMatrix();
    endPaint(pdc);
}

}  // namespace gfx

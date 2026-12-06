// -*-Mode: C++;-*-
//
// Cap of a closed surface cut by the slab front plane
//

#include <common.h>

#include "ClipCapPrim.hpp"
#include "DisplayContext.hpp"

namespace gfx {

using qlib::Matrix4D;
using qlib::Vector4D;

bool ClipCapPrim::isCapDraw(DisplayContext *pdc)
{
    return pdc->hasClipCapPass() && !pdc->isFile() && !pdc->isPickDraw() &&
           !pdc->isOccluderPass() && !pdc->isEdgeSection();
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

Vector4D ClipCapPrim::capPlanePoint(const Matrix4D &proj, double x, double y)
{
    Vector4D v(x, y, -1.0 + NDC_OFFSET, 1.0);
    proj.invert().xform4D(v);
    return Vector4D(v.x() / v.w(), v.y() / v.w(), v.z() / v.w());
}

void ClipCapPrim::beginCount(DisplayContext *pdc)
{
    m_proj = pdc->getProjMat();
    pdc->setClipCapPass(DisplayContext::CAP_COUNT);
    pdc->setProjMat(countProjMat(m_proj));
}

void ClipCapPrim::endCount(DisplayContext *pdc)
{
    pdc->setProjMat(m_proj);
}

void ClipCapPrim::paintSolid(DisplayContext *pdc, quint32 devcode)
{
    if (!m_quad.isValid()) {
        if (!m_quad.init(pdc)) {
            pdc->setClipCapPass(DisplayContext::CAP_NONE);
            return;
        }
        m_quad.setPolygonMode(DisplayContext::POLY_FILL);
        m_quad.alloc(pdc, 4, 2);
        m_quad.setFace(0, 0, 1, 2);
        m_quad.setFace(1, 0, 2, 3);
    }

    // The quad covers the screen, in eye coordinates (the projection moves
    // with the zoom, the slab and the AA jitter, so it is set every draw).
    static const double cx[4] = {-1.0, 1.0, 1.0, -1.0};
    static const double cy[4] = {-1.0, -1.0, 1.0, 1.0};
    for (int i = 0; i < 4; ++i) {
        m_quad.setVertex(i, capPlanePoint(m_proj, cx[i], cy[i]));
        m_quad.setNormal(i, Vector4D(0.0, 0.0, 1.0));
        m_quad.setColor(i, devcode);
    }
    m_quad.setUpdated(true);

    pdc->setClipCapPass(DisplayContext::CAP_PAINT);
    pdc->pushMatrix();
    pdc->loadMatrix(Matrix4D());
    m_quad.setEdgeLineType(DisplayContext::ELT_NONE);
    m_quad.draw(pdc);
    pdc->popMatrix();
    pdc->setClipCapPass(DisplayContext::CAP_NONE);
}

}  // namespace gfx

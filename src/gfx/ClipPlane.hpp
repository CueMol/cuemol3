// -*-Mode: C++;-*-
//
//  Clip plane of a renderer
//

#pragma once

#include <qlib/Vector4D.hpp>

namespace gfx {

/// A plane that cuts a renderer: the half space dot(normal, x - point) < 0
/// is removed. The normal (unit length) points into the kept side, so the
/// outward normal of the cut face is -normal.
struct ClipPlane
{
    qlib::Vector4D normal;
    qlib::Vector4D point;

    ClipPlane() = default;
    ClipPlane(const qlib::Vector4D &n, const qlib::Vector4D &p) : normal(n), point(p) {}
};

}  // namespace gfx

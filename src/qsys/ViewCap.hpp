// -*-Mode: C++;-*-
//
// View capability info
//

#ifndef QSYS_VIEW_CAP_HPP_INCLUDE_
#define QSYS_VIEW_CAP_HPP_INCLUDE_

#include "qsys.hpp"

namespace qsys {

  class QSYS_API ViewCap
  {
  public:
    ViewCap() {}
    virtual ~ViewCap() {}

    /// vertex buffer object
    virtual bool hasVBO() const { return false; }
    /// framebuffer object
    virtual bool hasFBO() const { return false; }

    /// vertex shader
    virtual bool hasVertShader() const { return false; }
    /// fragment shader
    virtual bool hasFragShader() const { return false; }
    /// geoetry shader
    virtual bool hasGeomShader() const { return false; }

    /// GPU ID-buffer picking: unsigned-integer color render targets
    /// (gfx::RT_COLOR_RGBA32UI) with requestReadColorUInt(), integer vertex
    /// attributes and the *_pick_* shader programs. When false the View
    /// uses the CPU point hit test (uxp_gui / desktop OpenGL).
    virtual bool hasGpuPick() const { return false; }

    /// Float colour render targets (gfx::RT_COLOR_RGBA16F,
    /// RT_NORMAL_RGBA16F): the temporal jitter accumulation, the AO passes
    /// and the veil composite need them. Asked here, up front, and not
    /// found out by a target that fails to be made: a backend may report
    /// such a failure only later (WebGPU).
    virtual bool hasFloatColorTarget() const { return false; }

    /// Compute shaders (no OpenGL backend has them; a WebGPU one does).
    virtual bool hasCompute() const { return false; }

  };
}

#endif


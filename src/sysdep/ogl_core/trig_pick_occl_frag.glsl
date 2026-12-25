// -*-Mode: C++;-*-
//
//  Triangle fragment shader for the GPU ID-buffer pick pass, for geometry
//  that has to occlude what is behind it although it has no name (the slab
//  cap of a surface, gfx::ClipCapPrim). Writes the renderer index with the
//  name 0, which the pick decodes as no hit; no fragment is discarded (the
//  cap's stencil count also needs every fragment).
//
#define varying in

#include "pick_inc.glsl"
#include "matrices_inc.glsl"

////////////////////
// DrawParamsBlock UBO: binding point 2 (TrigGpuPrim::PickDrawParams)

layout(std140) uniform DrawParamsBlock {
    float frag_alpha;       // offset 0
    int   enable_lighting;  // offset 4
    int   u_nodepth;        // offset 8
    float _pad;             // offset 12
    PICK_DRAWPARAMS_TAIL    // offset 16
};

////////////////////
// Varying variables

flat varying uint v_hitName;
// Signed distances to the clip planes of the renderer (matrices_inc.glsl)
varying vec4 v_clipDist;

// The pick target has a single unsigned-integer attachment.
layout(location = 0) out uvec4 o_Pick;

void main(void)
{
    // cut by the clip planes of the renderer (or, in a cap count pass,
    // keep what lies behind the plane)
    if (isClipped(v_clipDist)) discard;

    o_Pick = uvec4(u_rend_idx, 0u, u_outer_name, 0u);
}

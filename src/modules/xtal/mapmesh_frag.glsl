// -*-Mode: C++;-*-
//
//  mapmesh_frag.glsl:
//    fragment shader
//

#include <fog_inc.glsl>

in float v_fogCoord;
// Signed distances to the clip planes of the renderer (matrices_inc.glsl)
in vec4 v_clipDist;

////////////////////
// DrawParamsBlock UBO: binding point 2

layout(std140) uniform DrawParamsBlock {
    float frag_alpha;  // offset 0
    int   ncol;        // offset 4
    int   nrow;        // offset 8
    int   isolevel;    // offset 12
    vec4  u_color;     // offset 16
};

layout(location = 0) out vec4 o_FragColor;
// Wireframe mesh has no usable surface normal: write the sentinel (0,0,0) so
// GTAO leaves these pixels unshaded. vec4 to match o_FragColor (Apple Metal GL
// mishandles mixed vec4/vec3 MRT).
layout(location = 1) out vec4 o_Normal;
// MRT material for the Fast GI composite (fog_inc.glsl encodeMaterial; 0 = none).
layout(location = 2) out vec4 o_Material;

void main (void)
{
  // cut by the clip planes of the renderer
  if (any(lessThan(v_clipDist, vec4(0.0)))) discard;

  // Drawn without a normal: casts no AO, so not part of the occluder-only
  // pass (the probe bake, fog_inc.glsl isOccluderPass).
  if (isOccluderPass()) discard;
  o_FragColor = vec4(u_color.rgb, u_color.a * frag_alpha);
  o_Normal = vec4(0.0, 0.0, 0.0, 1.0);
  o_Material = vec4(0.0);
}

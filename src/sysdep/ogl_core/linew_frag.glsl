// -*-Mode: C++;-*-
//
//  Default fragment shader for OpenGL
//
#define varying in

#include "fog_inc.glsl"

////////////////////
// DrawParamsBlock UBO: binding point 2

layout(std140) uniform DrawParamsBlock {
    float frag_alpha;   // offset 0
    float lineWidth;    // offset 4
    float stippleLen;   // offset 8
    int   u_nodepth;    // offset 12
    vec2  screenSize;   // offset 16
    int   use_u_color;  // offset 24
    float _pad;         // offset 28
    vec4  u_color;      // offset 32
};

////////////////////
// Varying

varying float v_length;
varying vec4 v_frontColor;
varying float v_fogCoord;
// Signed distances to the clip planes of the renderer (matrices_inc.glsl)
varying vec4 v_clipDist;

layout(location = 0) out vec4 o_FragColor;
// Lines have no surface normal: write the sentinel (0,0,0) so GTAO leaves these
// pixels unshaded. vec4 to match o_FragColor (Apple Metal GL mishandles mixed
// vec4/vec3 MRT).
layout(location = 1) out vec4 o_Normal;
// MRT material for the Fast GI composite (fog_inc.glsl encodeMaterial; 0 = none).
layout(location = 2) out vec4 o_Material;

void main(void)
{
    // cut by the clip planes of the renderer
    if (any(lessThan(v_clipDist, vec4(0.0)))) discard;

    // Drawn without a normal: casts no AO, so not part of the occluder-only
    // pass (the probe bake, fog_inc.glsl isOccluderPass).
    if (isOccluderPass()) discard;

    if (stippleLen > 0.0) {
        float stipos = mod(v_length, stippleLen);
        if (stipos < stippleLen * 0.5) {
            discard;
        }
    }

    vec4 color;
    if (use_u_color != 0) {
        color = u_color;
    } else {
        color = v_frontColor;
    }

    o_FragColor = fragFogColor(color, frag_alpha, v_fogCoord);
    o_Normal = vec4(0.0, 0.0, 0.0, 1.0);
    o_Material = vec4(0.0);
}

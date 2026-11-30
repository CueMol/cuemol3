// -*-Mode: C++;-*-
//
//  Pixel drawing shader for OpenGL
//
#define varying in

#include "fog_inc.glsl"

////////////////////
// DrawParamsBlock UBO: binding point 2

layout(std140) uniform DrawParamsBlock {
    float frag_alpha;     // offset 0
    float u_anchorX;      // offset 4 (must match the vertex shader's block)
    float u_anchorY;      // offset 8
    float _p3;            // offset 12 (padding for vec3 alignment)
    vec3  u_position;     // offset 16
    float _p4;            // offset 28
    vec2  u_size;         // offset 32
    vec2  u_viewportSize; // offset 40
    vec3  u_colorBias;    // offset 48
    float _p5;            // offset 60
};

////////////////////
// Regular uniforms (samplers cannot go in UBO)
uniform sampler2D u_texture;

////////////////////
// Varying variables

varying vec2 v_texCoord;
varying float v_fogCoord;

layout(location = 0) out vec4 o_FragColor;
// Billboard glyphs have no surface normal: write the sentinel (0,0,0) so GTAO
// leaves these pixels unshaded. vec4 to match o_FragColor (Apple Metal GL
// mishandles mixed vec4/vec3 MRT).
layout(location = 1) out vec4 o_Normal;
// MRT material for the Fast GI composite (fog_inc.glsl encodeMaterial; 0 = none).
layout(location = 2) out vec4 o_Material;

void main()
{
    // Drawn without a normal: casts no AO, so not part of the occluder-only
    // pass (the probe bake, fog_inc.glsl isOccluderPass).
    if (isOccluderPass()) discard;

    // RGBA image: an alpha mask comes as white with its alpha and takes the
    // colour; a coloured image comes with u_colorBias = (1,1,1).
    vec4 c = texture(u_texture, v_texCoord) * vec4(u_colorBias, 1.0);

    // Keep the faint tail of a soft shadow; drop only the empty pixels
    if (c.a <= 1.0 / 255.0) {
        discard;
    }

    o_FragColor = fragFogColor(c, frag_alpha, v_fogCoord);
    // The glyphs (and a background box) mark their pixels with the sentinel
    // normal so the AO leaves them unshaded. A faint pixel (a shadow, the
    // edge of a glyph) writes alpha 0: where the normal target is blended
    // (tritium) the surface under it keeps its normal, otherwise it is
    // cleared like before.
    o_Normal = vec4(0.0, 0.0, 0.0, c.a >= 0.5 ? 1.0 : 0.0);
    o_Material = vec4(0.0);
}

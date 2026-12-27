// -*-Mode: C++;-*-
//
//  fragment shader body for spheres (impostor ray-sphere intersection)
//
//  Included by sphere_frag.glsl (shading) and sphere_pick_frag.glsl
//  (PICK_MODE: GPU ID-buffer pick pass). Do not add to GLSL_SHADER_FILES;
//  it is an include-only body.
//
#define varying in

#include <matrices_inc.glsl>
#include <clip_cap_inc.glsl>
#ifdef PICK_MODE
#include <pick_inc.glsl>
#else
#include <lighting_inc.glsl>
#include <fog_inc.glsl>
#endif

////////////////////
// DrawParamsBlock UBO: binding point 2

layout(std140) uniform DrawParamsBlock {
    float frag_alpha;   // offset 0
    float u_edge;       // offset 4
    int   u_bsilh;      // offset 8
    float u_capMode;    // offset 12: 0 = body, 1 / 2 = slab cap, 3 / 4 = clip plane cap (2, 4: in u_edgecolor)
    vec4  u_edgecolor;  // offset 16
#ifdef PICK_MODE
    PICK_DRAWPARAMS_TAIL  // offset 32
#endif
};

////////////////////
// Varying variables

varying vec4 v_color;
varying vec2 v_impos;
varying vec4 v_ecpos;
varying float v_radius;
varying float v_edgeratio;
flat varying vec3 v_center;

#ifdef PICK_MODE
flat varying uint v_hitName;
// The pick target has a single unsigned-integer attachment.
layout(location = 0) out uvec4 o_Pick;
#else
layout(location = 0) out vec4 o_FragColor;
// MRT eye-space normal for GTAO (sentinel (0,0,0) -> reconstruct from depth).
// vec4 to match o_FragColor's component count (Apple Metal GL mishandles MRT
// with mixed vec4/vec3 outputs and broadcasts output 0 to all targets).
layout(location = 1) out vec4 o_Normal;
// MRT material for the Fast GI composite (fog_inc.glsl encodeMaterial; 0 = none).
layout(location = 2) out vec4 o_Material;
#endif

// The window depth range. It is never changed from its default (0..1), so it
// is written here and not read from gl_DepthRange, which a backend other than
// OpenGL does not have.
const float DEPTH_RANGE_NEAR = 0.0;
const float DEPTH_RANGE_FAR = 1.0;

void main()
{
    if (u_capMode > 0.0) {
        // Slab cap: the cap plane point of this pixel, if inside the sphere
        vec3 dc = v_ecpos.xyz - v_center;
        float pw = dot(dc, dc) - v_radius * v_radius;
        if (pw >= 0.0) discard;
        bool bPlaneCap = isPlaneCap(u_capMode);
        if (bPlaneCap) {
            // on the clip plane (which does not cut its own cap), behind
            // the depth of the plane at this pixel
            gl_FragDepth = min(gl_FragCoord.z + capDepth(pw, PCAP_SPH_DEPTH0, PCAP_SPH_DEPTH1),
                               DEPTH_RANGE_FAR);
        }
        else {
            // the slab cap is cut by the clip planes of the renderer
            if (isClipped(clipDists(v_ecpos.xyz))) discard;
            gl_FragDepth = mix(DEPTH_RANGE_NEAR, DEPTH_RANGE_FAR,
                               capDepth(pw, CAP_SPH_DEPTH0, CAP_SPH_DEPTH1));
        }
#ifdef PICK_MODE
        if (v_hitName == 0u) discard;
        o_Pick = uvec4(u_rend_idx, v_hitName, u_outer_name, 0u);
#else
        // the cut face looks out of the kept side of the plane
        vec3 cnorm = bPlaneCap ? -u_ClipPlanes[0].xyz : vec3(0.0, 0.0, 1.0);
        vec4 ccol = isSolidCap(u_capMode) ? vec4(u_edgecolor.rgb, v_color.a) : v_color;
        bool cNoNormal = isAmbientOnlyLight();
        o_FragColor = fragFogColor(flight2(cnorm, v_ecpos, ccol), frag_alpha, ffog(v_ecpos.z));
        o_Normal = cNoNormal ? vec4(0.0, 0.0, 0.0, 1.0) : encodeNormalAmbient(cnorm, g_ambientFraction);
        o_Material = cNoNormal ? vec4(0.0) : encodeMaterial();
#endif
        return;
    }

    float dist = length(v_impos);
    float fd;
    vec4 ecpos = v_ecpos;

    if (dist > v_edgeratio) {
        discard;
    }

    float far = DEPTH_RANGE_FAR;
    float near = DEPTH_RANGE_NEAR;

    bool bEdge = (dist > 1.0) ? true : false;

    float nd;
    vec3 normal;
    float depth;

    if (bEdge) {
        // edge
        nd = 0.0;
        normal = vec3(v_impos.xy, 0.0);
        depth = 0.0;
    } else {
        nd = sqrt(1.0 - dist * dist);
        normal = vec3(v_impos.xy, nd);
        depth = nd * v_radius;
    }

    ecpos.z += depth;

    // cut by the clip planes of the renderer (at the visible surface point)
    if (isClipped(clipDists(ecpos.xyz))) discard;
    vec4 clip_space_pos = u_ProjectionMatrix * ecpos;
    float ndc_depth = clip_space_pos.z / clip_space_pos.w;
    fd = (((far - near) * ndc_depth) + near + far) / 2.0;

    // re-apply clipping by the view volume
    if (fd > far || fd < near) {
        discard;
    }

    // set depth
    if (bEdge && u_bsilh != 0) {
        // edge
        gl_FragDepth = 0.99;
    } else {
        gl_FragDepth = fd;
    }

#ifdef PICK_MODE
    // The silhouette ring and unnamed spheres are not pickable.
    if (bEdge || v_hitName == 0u) discard;
    o_Pick = uvec4(u_rend_idx, v_hitName, u_outer_name, 0u);
#else
    // The silhouette ring and a material lit by the ambient light alone are
    // drawn without a normal: no AO, no tone curve, and no occluder in the
    // occluder-only pass (the probe bake).
    bool noNormal = bEdge || isAmbientOnlyLight();
    if (noNormal && isOccluderPass()) discard;

    // color calculation
    vec4 color;
    if (bEdge) {
        // edge
        color = u_edgecolor;
    } else {
        color = flight2(normal, ecpos, v_color);
    }

    // fog calculation
    float fogz = ffog(ecpos.z);
    o_FragColor = fragFogColor(color, frag_alpha, fogz);

    // Eye-space sphere normal (sentinel on the silhouette edge ring).
    // Length encodes the ambient fraction (AO applies to the ambient only).
    o_Normal = noNormal ? vec4(0.0, 0.0, 0.0, 1.0) : encodeNormalAmbient(normal, g_ambientFraction);
    o_Material = noNormal ? vec4(0.0) : encodeMaterial();
#endif
}

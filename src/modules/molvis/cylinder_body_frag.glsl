// -*-Mode: C++;-*-
//
//  fragment shader body for cylinders (impostor ray-cylinder intersection)
//
//  Included by cylinder_frag.glsl (shading) and cylinder_pick_frag.glsl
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
varying float v_ndec;
varying float v_flag;

varying float v_depmx;
varying vec2 v_normadj;
// The two columns of the 2x2 normal matrix (see the vertex shader).
varying vec4 v_normmat;
flat varying vec3 v_capA;
flat varying vec3 v_capB;
flat varying float v_capR;

#ifdef PICK_MODE
flat varying uint v_hitNameA;
flat varying uint v_hitNameB;
// The pick target has a single unsigned-integer attachment.
layout(location = 0) out uvec4 o_Pick;
#else
layout(location = 0) out vec4 o_FragColor;
// MRT eye-space normal for GTAO (sentinel (0,0,0) -> reconstruct from depth).
// vec4 to match o_FragColor (Apple Metal GL mishandles mixed vec4/vec3 MRT).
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
        // Slab cap: the cap plane point of this pixel, if inside the
        // cylinder (between the flat ends, within the radius of the axis)
        vec3 cd = v_capB - v_capA;
        float cl2 = dot(cd, cd);
        float ct = (cl2 > 0.0) ? dot(v_ecpos.xyz - v_capA, cd) / cl2 : 0.0;
        if (ct < 0.0 || ct > 1.0) discard;
        vec3 cq = v_ecpos.xyz - (v_capA + cd * ct);
        float pw = dot(cq, cq) - v_capR * v_capR;
        if (pw >= 0.0) discard;
        bool bPlaneCap = isPlaneCap(u_capMode);
        if (bPlaneCap) {
            // on the clip plane (which does not cut its own cap), behind
            // the depth of the plane at this pixel
            gl_FragDepth = min(gl_FragCoord.z + capDepth(pw, PCAP_CYL_DEPTH0, PCAP_CYL_DEPTH1),
                               DEPTH_RANGE_FAR);
        }
        else {
            // the slab cap is cut by the clip planes of the renderer
            if (isClipped(clipDists(v_ecpos.xyz))) discard;
            gl_FragDepth = mix(DEPTH_RANGE_NEAR, DEPTH_RANGE_FAR,
                               capDepth(pw, CAP_CYL_DEPTH0, CAP_CYL_DEPTH1));
        }
#ifdef PICK_MODE
        uint cid = (ct < 0.5) ? v_hitNameA : v_hitNameB;
        if (cid == 0u) discard;
        o_Pick = uvec4(u_rend_idx, cid, u_outer_name, 0u);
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

    float adj_cen = sqrt(max(0.0, 1.0 - v_impos.x * v_impos.x));
    float disp_cir = adj_cen * v_ndec;
    float far = DEPTH_RANGE_FAR;
    float near = DEPTH_RANGE_NEAR;

    float imy = v_impos.y;
    imy -= disp_cir * v_flag;

    // discard the impostor pixels out of the cylinder
    if (imy <= -1.0 || 1.0 <= imy) {
        discard;
    }

    bool bEdge = (v_impos.x < -1.0 || v_impos.x > 1.0) ? true : false;

    float depth = v_depmx * adj_cen;

    vec4 ecpos = v_ecpos;
    ecpos.z += bEdge ? 0.0 : depth;

    // cut by the clip planes of the renderer (at the visible surface point)
    if (isClipped(clipDists(ecpos.xyz))) discard;

    vec4 clip_space_pos = u_ProjectionMatrix * ecpos;
    float ndc_depth = clip_space_pos.z / clip_space_pos.w;
    float fd = (((far - near) * ndc_depth) + near + far) / 2.0;

    // re-apply clipping by the view volume
    if (fd < near || fd > far) {
        discard;
    }

    // set depth
    if (bEdge && u_bsilh != 0)
        gl_FragDepth = 0.99;
    else
        gl_FragDepth = fd;

#ifdef PICK_MODE
    if (bEdge) discard;
    // v_impos.y runs from -1 at the ta end to +1 at the tb end: each half of
    // the cylinder picks the name of its own end (a full bond splits at the
    // midpoint, a bicolor half carries the same name at both ends).
    uint id = (imy < 0.0) ? v_hitNameA : v_hitNameB;
    if (id == 0u) discard;
    o_Pick = uvec4(u_rend_idx, id, u_outer_name, 0u);
#else
    // The silhouette edge and a material lit by the ambient light alone are
    // drawn without a normal: no AO, no tone curve, and no occluder in the
    // occluder-only pass (the probe bake).
    bool noNormal = bEdge || isAmbientOnlyLight();
    if (noNormal && isOccluderPass()) discard;

    // color calculation
    vec4 color;
    vec4 onrm = vec4(0.0, 0.0, 0.0, 1.0);
    if (bEdge) {
        color = vec4(u_edgecolor.rgb, v_color.a);
    } else {
        vec3 normal = vec3(v_impos.x, v_normadj.x * adj_cen, v_normadj.y * adj_cen);
        // Map the local (across-axis, along-axis) components into eye-space
        // screen x/y. v_normmat.xy is the axis screen direction and v_normmat.zw
        // the perpendicular (across) direction, so the across component follows
        // [1] and the along component follows [0]. (A plain "normal.xy *=
        // v_normmat" returns the x/y swapped, which is invisible to the headlight
        // diffuse term but breaks the screen-space GTAO normal.)
        normal.xy = normal.x * v_normmat.zw + normal.y * v_normmat.xy;

        color = flight2(normal, ecpos, v_color);
        // Length encodes the ambient fraction (AO applies to the ambient only).
        if (!noNormal) onrm = encodeNormalAmbient(normal, g_ambientFraction);
    }

    // fog calculation
    float fogz = ffog(ecpos.z);
    color = fragFogColor(color, frag_alpha, fogz);

    o_FragColor = color;
    // Eye-space cylinder normal (sentinel on the silhouette edge).
    o_Normal = onrm;
    o_Material = (dot(onrm.xyz, onrm.xyz) > 0.0) ? encodeMaterial() : vec4(0.0);
#endif
}

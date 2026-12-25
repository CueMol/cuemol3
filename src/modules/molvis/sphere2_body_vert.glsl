// -*-Mode: C++;-*-
//
//  vertex shader body for spheres (predefined attribute locations)
//
//  Included by sphere2_vertex.glsl (direct position) and
//  sphere2idx_vertex.glsl (coordinate texture). Do not add to
//  GLSL_SHADER_FILES; it is an include-only body.
//
#define varying out

#include <matrices_inc.glsl>
#include <clip_cap_inc.glsl>

#ifdef USE_COORD_TEX
#include <lib_atoms.glsl>
#endif

#ifdef PICK_MODE
#include <pick_inc.glsl>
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
// Vertex attributes (predefined locations)

#ifdef USE_COORD_TEX
// atom index into the coordinate texture
layout(location = 0) in float a_index;
uniform sampler2D u_coordTex;
#else
// position
layout(location = 0) in vec4 a_vertex;
#endif

// impostor
layout(location = 1) in vec2 a_impos;

// radius
layout(location = 2) in float a_radius;

// color
layout(location = 3) in vec4 a_color;

#ifdef PICK_MODE
// encoded hit name (integer attribute, pick pass only)
layout(location = 4) in uint a_hitName;
#endif

////////////////////
// Varying variables

varying vec4 v_color;
varying vec2 v_impos;
varying vec4 v_ecpos;
varying float v_radius;
varying float v_edgeratio;
// sphere centre (eye) and radius, for the slab cap
flat varying vec3 v_center;
#ifdef PICK_MODE
flat varying uint v_hitName;
#endif

////////////////////
// Program

void main()
{
    vec4 pos;

#ifdef USE_COORD_TEX
    pos = getAtomPos(u_coordTex, int(a_index));
#else
    pos = a_vertex;
#endif

    pos = u_ModelViewMatrix * pos;
    v_center = pos.xyz;

    if (isPlaneCap(u_capMode)) {
        // Cap of the renderer's clip plane: a quad on the plane around the
        // section of the sphere (collapsed to a point when the plane misses)
        vec4 pl = u_ClipPlanes[0];
        vec3 pu, pv;
        capPlaneFrame(pl.xyz, pu, pv);
        float dn = dot(pl.xyz, pos.xyz) + pl.w;
        float rc = sqrt(max(a_radius * a_radius - dn * dn, 0.0));
        pos = vec4((dot(pos.xyz, pu) + a_impos.x * rc) * pu +
                   (dot(pos.xyz, pv) + a_impos.y * rc) * pv - pl.w * pl.xyz, 1.0);
        v_ecpos = pos;
        gl_Position = u_ProjectionMatrix * pos;
        v_edgeratio = 1.0;
        v_impos = a_impos;
    }
    else if (u_capMode > 0.0) {
        // Slab cap: a quad on the cap plane around the section of the
        // sphere (collapsed to a point when the plane misses the sphere)
        float zc = capPlaneZ(u_ProjectionMatrix);
        float dz = zc - pos.z;
        float rc = sqrt(max(a_radius * a_radius - dz * dz, 0.0));
        pos = vec4(pos.xy + a_impos.xy * rc, zc, 1.0);
        v_ecpos = pos;
        gl_Position = u_ProjectionMatrix * pos;
        v_edgeratio = 1.0;
        v_impos = a_impos;
    }
    else {
        pos.xy = pos.xy + a_impos.xy * (a_radius + u_edge);
        v_ecpos = pos;
        gl_Position = u_ProjectionMatrix * pos;
        v_edgeratio = (a_radius + u_edge) / a_radius;
        v_impos = a_impos * v_edgeratio;
    }
    v_radius = a_radius;
    v_color = a_color;
#ifdef PICK_MODE
    v_hitName = a_hitName;
#endif
}

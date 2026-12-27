// -*-Mode: C++;-*-
//
//  vertex shader body for cylinders (predefined attribute locations)
//
//  Included by cylinder_vertex.glsl (direct position) and
//  cylinder_idx_vertex.glsl (coordinate texture). Do not add to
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
// x = index of endpoint 1, y = index of endpoint 2 (into the coordinate
// texture). z = this vertex's parameter along the bond, w = the other end's
// parameter (0 -> pos1, 1 -> pos2, 0.5 -> midpoint). This lets one primitive
// draw a full bond (0..1) or a bicolour half (0..0.5, 0.5..1) with the split
// point computed in the shader so it follows the atoms.
layout(location = 0) in vec4 a_cyl;
uniform sampler2D u_coordTex;
#else
// position
layout(location = 0) in vec3 a_vertex;

// direction (oth-pos)
layout(location = 1) in vec3 a_dir;
#endif

// impostor
layout(location = 2) in vec2 a_impos;

// radius
layout(location = 3) in float a_radius;

// color
layout(location = 4) in vec4 a_color;

#ifdef PICK_MODE
// encoded hit names of the ta end (A) and the tb end (B); pick pass only
layout(location = 5) in uint a_hitNameA;
layout(location = 6) in uint a_hitNameB;
#endif

////////////////////
// Varying variables

varying vec4 v_color;
varying vec2 v_impos;
varying vec4 v_ecpos;
#ifdef PICK_MODE
flat varying uint v_hitNameA;
flat varying uint v_hitNameB;
#endif

varying float v_ndec;
varying float v_flag;
varying float v_depmx;
varying vec2 v_normadj;
// The two columns of the 2x2 normal matrix, (x: column 0, y: column 1).
// A matrix cannot pass between stages in every shading language.
varying vec4 v_normmat;
// axis ends (eye; A = the pos1 / ta end) and radius, for the slab cap
flat varying vec3 v_capA;
flat varying vec3 v_capB;
flat varying float v_capR;

////////////////////
// Program

void main()
{
#ifdef USE_COORD_TEX
  vec3 p1 = getAtomPos3(u_coordTex, int(a_cyl.x));
  vec3 p2 = getAtomPos3(u_coordTex, int(a_cyl.y));
  vec3 a_vertex = mix(p1, p2, a_cyl.z);
  vec3 a_dir = mix(p1, p2, a_cyl.w) - a_vertex;
#endif

  vec4 ec_tpos = u_ModelViewMatrix * vec4(a_vertex, 1.0);
  vec4 ec_opos = u_ModelViewMatrix * vec4((a_vertex+a_dir), 1.0);

  v_color = a_color;
#ifdef PICK_MODE
  v_hitNameA = a_hitNameA;
  v_hitNameB = a_hitNameB;
#endif
  v_capR = a_radius;
  // The two vertices with a_impos.y < 0 sit at the A end
  v_capA = (a_impos.y < 0.0) ? ec_tpos.xyz : ec_opos.xyz;
  v_capB = (a_impos.y < 0.0) ? ec_opos.xyz : ec_tpos.xyz;

  if (isPlaneCap(u_capMode)) {
    // Cap of the renderer's clip plane: the slab cap below, in the frame of
    // the plane (pu, pv along the plane, the signed distance across it)
    vec4 pl = u_ClipPlanes[0];
    vec3 pu, pv;
    capPlaneFrame(pl.xyz, pu, pv);
    vec3 ca = v_capA;
    vec3 cd = v_capB - v_capA;
    float sa = dot(pl.xyz, ca) + pl.w;
    float sd = dot(pl.xyz, cd);
    float t0 = 0.0;
    float t1 = 1.0;
    if (abs(sd) > 1.0e-6) {
      float u0 = (-a_radius - sa) / sd;
      float u1 = (a_radius - sa) / sd;
      t0 = max(0.0, min(u0, u1));
      t1 = min(1.0, max(u0, u1));
    }
    else if (abs(sa) >= a_radius) {
      t1 = -1.0;
    }
    vec2 lo = vec2(dot(ca, pu), dot(ca, pv));
    vec2 hi = lo;
    if (t0 <= t1) {
      vec3 e0 = ca + cd * t0;
      vec3 e1 = ca + cd * t1;
      vec2 q0 = vec2(dot(e0, pu), dot(e0, pv));
      vec2 q1 = vec2(dot(e1, pu), dot(e1, pv));
      lo = min(q0, q1) - vec2(a_radius);
      hi = max(q0, q1) + vec2(a_radius);
    }
    vec4 ce = vec4(((a_impos.x < 0.0) ? lo.x : hi.x) * pu +
                   ((a_impos.y < 0.0) ? lo.y : hi.y) * pv - pl.w * pl.xyz, 1.0);
    gl_Position = u_ProjectionMatrix * ce;
    v_ecpos = ce;
    v_impos = a_impos;
    v_ndec = 0.0;
    v_flag = 0.0;
    v_depmx = 0.0;
    v_normadj = vec2(0.0);
    v_normmat = vec4(1.0, 0.0, 0.0, 1.0);
    return;
  }

  if (u_capMode > 0.0) {
    // Slab cap: a quad on the cap plane over the part of the axis within one
    // radius of the plane, widened by the radius (collapsed when empty)
    float zc = capPlaneZ(u_ProjectionMatrix);
    vec3 ca = v_capA;
    vec3 cd = v_capB - v_capA;
    float t0 = 0.0;
    float t1 = 1.0;
    if (abs(cd.z) > 1.0e-6) {
      float u0 = (zc - a_radius - ca.z) / cd.z;
      float u1 = (zc + a_radius - ca.z) / cd.z;
      t0 = max(0.0, min(u0, u1));
      t1 = min(1.0, max(u0, u1));
    }
    else if (abs(ca.z - zc) >= a_radius) {
      t1 = -1.0;
    }
    vec2 lo = ca.xy;
    vec2 hi = ca.xy;
    if (t0 <= t1) {
      vec2 q0 = (ca + cd * t0).xy;
      vec2 q1 = (ca + cd * t1).xy;
      lo = min(q0, q1) - vec2(a_radius);
      hi = max(q0, q1) + vec2(a_radius);
    }
    vec4 ce = vec4((a_impos.x < 0.0) ? lo.x : hi.x, (a_impos.y < 0.0) ? lo.y : hi.y, zc, 1.0);
    gl_Position = u_ProjectionMatrix * ce;
    v_ecpos = ce;
    v_impos = a_impos;
    v_ndec = 0.0;
    v_flag = 0.0;
    v_depmx = 0.0;
    v_normadj = vec2(0.0);
    v_normmat = vec4(1.0, 0.0, 0.0, 1.0);
    return;
  }

  vec4 ec_dir = ec_opos - ec_tpos;
  vec2 n_vwdir = normalize(ec_dir.xy);
  vec3 n_ecdir = normalize(ec_dir.xyz);

  vec4 iec_dir = ec_dir * a_impos.y;
  vec2 n_ivwdir = normalize(iec_dir.xy);
  vec3 n_iecdir = normalize(iec_dir.xyz);

  float len = length(ec_dir.xyz);
  float vw_len = length(ec_dir.xy);

  float sinph = ec_dir.z / len;
  float rcosph = inversesqrt(1.0-sinph*sinph);
  float tanph = sinph * rcosph;
  float dec = a_radius * sinph;
  vec3 dec_dir = a_radius * tanph * n_ecdir;

  v_ndec = 2.0 * abs(dec) / vw_len;

  v_flag = sign( iec_dir.z );

  v_depmx = a_radius * rcosph;

  v_normadj = vec2(-sinph * a_impos.y, 1.0/rcosph);
  v_normmat = vec4(n_ivwdir.x, n_ivwdir.y,
                   -n_ivwdir.y, n_ivwdir.x);

  /////

  vec3 vert_dsp = vec3(-n_ivwdir.y,n_ivwdir.x,0);
  vert_dsp *= a_impos.x * (a_radius + u_edge);

  v_impos = a_impos;

  if ( dec > 0.0 ) {
    // extend the end of the cap
    vert_dsp -= dec_dir;

    v_impos.y *= 1.0 + v_ndec;
  }
  v_impos.x *= 1.0 + u_edge/a_radius;

  vec4 ec_pos_dsp = ec_tpos + vec4(vert_dsp, 0.0);
  gl_Position = u_ProjectionMatrix * ec_pos_dsp;

  v_ecpos = ec_pos_dsp;
}

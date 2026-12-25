// -*-Mode: C++;-*-
//
//  Slab cap of the impostor primitives (spheres, cylinders): the cap plane
//  and the window depth bands of the caps. Include-only.
//
//  The caps lie just behind the projection near plane. Window depth:
//    5e-5          caps of the meshes (gfx::ClipCapPrim, NDC z = -1 + 1e-4)
//    [6e-5, 8e-5)  sphere caps, ordered by power distance
//    [8e-5, 9e-5)  cylinder caps, ordered by power distance
//    9.5e-5        caps of the ballstick ring plates (NDC_OFFSET_BACK)
//  so a mesh cap hides the atoms inside it, a sphere cap wins over a
//  cylinder cap and the atoms and bonds cover the ring plate edges. gtao_frag.glsl treats a depth below 1e-4 as a cap pixel.
//

// NDC z of the cap plane offset (gfx::ClipCapPrim::NDC_OFFSET)
const float CAP_NDC_OFFSET = 1.0e-4;

const float CAP_SPH_DEPTH0 = 6.0e-5;
const float CAP_SPH_DEPTH1 = 8.0e-5;
const float CAP_CYL_DEPTH0 = 8.0e-5;
const float CAP_CYL_DEPTH1 = 9.0e-5;

// Scale of the power distance mapping (square angstrom)
const float CAP_POWER_C = 4.0;

// Eye z of the cap plane for the projection P (orthographic or perspective):
// the z whose NDC z is -1 + CAP_NDC_OFFSET.
float capPlaneZ(mat4 P)
{
    float n = -1.0 + CAP_NDC_OFFSET;
    return (P[3][2] - n * P[3][3]) / (n * P[2][3] - P[2][2]);
}

// Window depth in [d0, d1) of a cap point with power distance p (< 0 inside
// the primitive): p / (C - p) maps (-inf, 0) onto (-1, 0) monotonically and
// independently of the radius, so the least power distance is the nearest.
float capDepth(float p, float d0, float d1)
{
    float q = p / (CAP_POWER_C - p);
    return d0 + (d1 - d0) * (1.0 + q);
}

////////////////////
// Cap of a clip plane of the renderer (u_ClipPlanes[0], matrices_inc.glsl).
// u_capMode 3 / 4 paints the section of a sphere or a cylinder on that
// plane instead of the slab cap plane (1 / 2). The plane has no fixed window
// depth, so the caps are ordered by a band added to the depth of the plane
// at the pixel -- towards the back, so that a cap never comes out in front
// of the body of its own primitive when the plane faces away:
//   +0              caps of the meshes (gfx::ClipCapPrim::paintPlaneSolid)
//   [+0, +2e-5)     sphere caps, ordered by power distance
//   [+2e-5, +3e-5)  cylinder caps, ordered by power distance
const float PCAP_SPH_DEPTH0 = 0.0;
const float PCAP_SPH_DEPTH1 = 2.0e-5;
const float PCAP_CYL_DEPTH0 = 2.0e-5;
const float PCAP_CYL_DEPTH1 = 3.0e-5;

bool isPlaneCap(float capMode) { return capMode > 2.5; }
// one colour (u_edgecolor) rather than the colours of the primitive
bool isSolidCap(float capMode) { return (capMode > 1.5 && capMode < 2.5) || capMode > 3.5; }

// Two unit vectors spanning the plane of normal n: a point of the plane
// (n, w) is a u + b v - w n.
void capPlaneFrame(vec3 n, out vec3 u, out vec3 v)
{
    vec3 a = abs(n);
    vec3 e = (a.x <= a.y && a.x <= a.z) ? vec3(1.0, 0.0, 0.0)
                                        : ((a.y <= a.z) ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0));
    u = normalize(cross(n, e));
    v = cross(n, u);
}

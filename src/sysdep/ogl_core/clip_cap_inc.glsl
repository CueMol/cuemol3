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

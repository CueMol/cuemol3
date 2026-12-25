// -*-Mode: C++;-*-
//
//  Matrices UBO GLSL include file
//

#pragma once

////////////////////
// MatricesBlock UBO: binding point 0
// u_NormalMatrix is stored as mat4 for std140 compatibility.
// Use mat3(u_NormalMatrix) in shaders that need mat3.

layout(std140) uniform MatricesBlock {
    mat4 u_ModelViewMatrix;   // offset 0,   64 bytes
    mat4 u_ProjectionMatrix;  // offset 64,  64 bytes
    mat4 u_NormalMatrix;      // offset 128, 64 bytes (logically mat3, padded as mat4)
    vec4 u_ClipPlanes[4];     // offset 192, 64 bytes: eye-space clip planes of the renderer
    vec4 u_ClipInfo;          // offset 256, 16 bytes: .x = number of clip planes, .y = 1 in the cap count pass
};

////////////////////
// Clip planes of the renderer (docs/architecture/renderer-clip-plane.md).
// A plane is (unit normal into the kept side, offset) in eye coordinates:
// the points with dot(n, p) + w < 0 are cut.

// Clip values of the eye-space point. A vertex shader passes them on as a
// varying (v_clipDist; they are linear in the eye position) and the fragment
// shader discards where isClipped() is true.
//
// Normally they are the signed distances to the planes (1 for the unused
// ones). In the count pass of the cap of plane 0 (u_ClipInfo.y) they are
// (s, q, 1, 1): s the signed distance and q = dot(n, v), v the view ray of
// the pixel -- the eye position itself in a perspective view, (0, 0, -1) in
// an orthographic one. s * q > 0 holds for the fragments behind the plane
// along the ray, whichever way the plane faces.
vec4 clipDists(vec3 ecpos)
{
    vec4 d = vec4(1.0);
    int n = int(u_ClipInfo.x);
    if (u_ClipInfo.y > 0.5) {
        vec4 pl = u_ClipPlanes[0];
        d.x = dot(pl.xyz, ecpos) + pl.w;
        d.y = (u_ProjectionMatrix[2][3] != 0.0) ? d.x - pl.w : -pl.z;
        return d;
    }
    for (int i = 0; i < n; ++i)
        d[i] = dot(u_ClipPlanes[i].xyz, ecpos) + u_ClipPlanes[i].w;
    return d;
}

// True if a fragment with the interpolated clip values d is to be discarded.
bool isClipped(vec4 d)
{
    if (u_ClipInfo.y > 0.5)
        return d.x * d.y <= 0.0;
    return any(lessThan(d, vec4(0.0)));
}

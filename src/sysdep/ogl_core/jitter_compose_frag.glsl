// Temporal-jitter compose fragment shader.
//
// Used by both the accumulate and the display steps of the temporal jitter
// supersampling path:
//   accumulate: additive blend (ONE,ONE), u_weight = 1/N, src = the per-sample
//               3D color -> the float accumulation target sums sample/N.
//   display:    no blend, u_weight = N/(sampleCount), src = the accumulation
//               target -> normalizes the partial sum to an average for output.

uniform sampler2D u_colorTex;
// The parameters of this pass (binding point 2). The members match the
// block declared for the program in gfx/PostProcGpuPrim.cpp, in order.
layout(std140) uniform DrawParamsBlock {
    float u_weight;
    // 1 = divide the colour by its alpha (an export with a transparent
    // background resolves its premultiplied colour this way).
    int u_unpremul;
};

in vec2 v_uv;

out vec4 o_FragColor;

void main()
{
    vec4 c = textureLod(u_colorTex, v_uv, 0.0) * u_weight;
    if (u_unpremul != 0) c.rgb = (c.a > 0.0) ? clamp(c.rgb / c.a, 0.0, 1.0) : vec3(0.0);
    o_FragColor = c;
}

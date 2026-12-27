/**
 * @file worker/server/gfx/spike/wgsl.ts
 * @description SPIKE (not for merge). WGSL written by hand for the programs
 * the WebGPU spike peer can draw. The uniform blocks have the layouts the
 * C++ side uploads (gfx::ShaderObject::MatricesBlock / FogBlock and the
 * primitive's DrawParams), so no C++ changes are needed to feed them.
 *
 * Left out against the GLSL: clip planes, toon / metal / Fresnel materials,
 * the MRT normal and material outputs.
 */

import { TRIG_FRAG_GENERATED, TRIG_VERT_GENERATED } from './wgslGenerated'

const BLOCKS = /* wgsl */ `
struct Matrices {
  modelView: mat4x4f,
  projection: mat4x4f,
  normal: mat4x4f,
  clipPlanes: array<vec4f, 4>,
  clipInfo: vec4f,
}
struct Fog {
  fogEnd: f32,
  fogScale: f32,
  occluderPass: f32,
  _p2: f32,
  fogColor: vec3f,
  _p3: f32,
  lightAmbient: f32,
  lightDiffuse: f32,
  lightSpecular: f32,
  lightNoClamp: f32,
  lightDir: vec4f,
  matExtra: vec4f,
}
@group(0) @binding(0) var<uniform> mats: Matrices;
@group(0) @binding(1) var<uniform> fog: Fog;

// GL clip space has z in [-w, w]; WebGPU's is [0, w]. The projection matrix
// comes from C++ in the GL convention, so the depth is remapped here.
fn toWgpuClip(p: vec4f) -> vec4f {
  return vec4f(p.x, p.y, (p.z + p.w) * 0.5, p.w);
}

fn toneMap(x: vec3f) -> vec3f {
  let knee = 0.7;
  let white = 1.5;
  let m = (white - knee) / (1.0 - knee);
  let t = clamp((x - vec3f(knee)) / (white - knee), vec3f(0.0), vec3f(1.0));
  let s = t * (m + t * ((3.0 - 2.0 * m) + t * (m - 2.0)));
  let shoulder = vec3f(knee) + (1.0 - knee) * s;
  return clamp(mix(x, shoulder, step(vec3f(knee), x)), vec3f(0.0), vec3f(1.0));
}

fn lit(normal: vec3f, color: vec4f) -> vec4f {
  let l = normalize(fog.lightDir.xyz);
  let h = normalize(fog.lightDir.xyz + vec3f(0.0, 0.0, 1.0));
  let nDotVP = max(0.0, dot(normal, l));
  let nDotHV = max(0.0, dot(normal, h));
  var pf = 0.0;
  if (nDotVP > 0.0) { pf = pow(max(nDotHV, 1e-6), max(fog.lightDir.w, 0.0)); }
  let rgb = fog.lightAmbient * color.rgb + fog.lightDiffuse * nDotVP * color.rgb + vec3f(fog.lightSpecular * pf);
  if (fog.lightNoClamp > 0.5) { return vec4f(rgb, color.a); }
  return vec4f(toneMap(rgb), clamp(color.a, 0.0, 1.0));
}

fn fogged(color: vec4f, alpha: f32, fogCoord: f32) -> vec4f {
  let f = clamp((fog.fogEnd - fogCoord) * fog.fogScale, 0.0, 1.0);
  return vec4f(mix(fog.fogColor, color.rgb, f), color.a * alpha);
}
`

/** gpu_trig: lit triangles (cartoon, tube, surfaces). */
export const TRIG = BLOCKS + /* wgsl */ `
struct DrawParams { fragAlpha: f32, enableLighting: i32, nodepth: i32, _pad: f32 }
@group(0) @binding(2) var<uniform> dp: DrawParams;

struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) color: vec4f,
  @location(1) fogCoord: f32,
  @location(2) ecNormal: vec3f,
}

@vertex fn vs(@location(0) aVertex: vec4f, @location(1) aNormal: vec4f, @location(2) aColor: vec4f) -> VOut {
  var o: VOut;
  let ec = mats.modelView * vec4f(aVertex.xyz, 1.0);
  o.pos = toWgpuClip(mats.projection * ec);
  o.ecNormal = (mats.normal * vec4f(aNormal.xyz, 0.0)).xyz;
  o.color = aColor;
  o.fogCoord = abs(ec.z);
  if (dp.nodepth > 0) {
    o.pos.z = 0.005;
    o.pos.w = 1.0;
    o.fogCoord = 0.0;
  }
  return o;
}

@fragment fn fs(i: VOut) -> @location(0) vec4f {
  var color = i.color;
  if (dp.enableLighting != 0 && dot(i.ecNormal, i.ecNormal) > 1e-12) {
    color = lit(normalize(i.ecNormal), i.color);
  }
  return fogged(color, dp.fragAlpha, i.fogCoord);
}
`

export interface SpikeProgram { vs: string; fs: string; vsEntry: string; fsEntry: string; drawParamsSize: number }

/** The programs the spike can draw, by the name C++ gives them: WGSL written by hand. */
export const PROGRAMS: Record<string, SpikeProgram> = {
  gpu_trig: { vs: TRIG, fs: TRIG, vsEntry: 'vs', fsEntry: 'fs', drawParamsSize: 16 },
}

/** The same, with WGSL converted from the project's GLSL (wgslGenerated.ts). */
export const PROGRAMS_GENERATED: Record<string, SpikeProgram> = {
  gpu_trig: { vs: TRIG_VERT_GENERATED, fs: TRIG_FRAG_GENERATED, vsEntry: 'main', fsEntry: 'main', drawParamsSize: 16 },
}

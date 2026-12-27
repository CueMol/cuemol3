#!/usr/bin/env node
/**
 * @file e2e/spike/computeMcProbe.mjs
 * @description Spike: marching cubes in a WebGPU compute shader, inside a
 * worker of the app's Electron. Extracts an isosurface of a synthetic map
 * (a few Gaussian peaks on an N^3 grid) with the library's own tables
 * (src/gfx/MarchingCubesTables.hpp, as mcTables.json), reports the time on
 * the GPU, the time to read the vertices back (what the CPU-side consumers
 * of a mesh would need), and checks the triangle count against the same
 * algorithm in JS.
 *
 * Usage (from tritium/react-gui): node e2e/spike/computeMcProbe.mjs [N ...]
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright-core'

const HERE = dirname(fileURLToPath(import.meta.url))
const APP_DIR = resolve(HERE, '../..')
const require = createRequire(import.meta.url)
const TABLES = readFileSync(resolve(HERE, 'mcTables.json'), 'utf8')
const sizes = process.argv.slice(2).map(Number).filter(Boolean)
if (!sizes.length) sizes.push(64, 128, 192)

const WORKER = `
const T = ${TABLES}
function field(n) {
  const f = new Float32Array(n * n * n)
  const peaks = [[0.33, 0.33, 0.33, 1.0, 0.016], [0.62, 0.54, 0.42, 0.8, 0.024], [0.42, 0.66, 0.66, 0.6, 0.010], [0.7, 0.3, 0.7, 0.9, 0.02]]
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let v = 0
    for (const [px, py, pz, h, w] of peaks) {
      const dx = x / n - px, dy = y / n - py, dz = z / n - pz
      v += h * Math.exp(-(dx * dx + dy * dy + dz * dz) / w)
    }
    f[(z * n + y) * n + x] = v
  }
  return f
}
// The same algorithm on the CPU, for the count and a rough time.
function cpuCount(f, n, level) {
  let tris = 0
  for (let z = 0; z < n - 1; z++) for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
    let idx = 0
    for (let c = 0; c < 8; c++) {
      const o = T.cubeVertexOffset
      if (f[((z + o[c * 3 + 2]) * n + y + o[c * 3 + 1]) * n + x + o[c * 3]] <= level) idx |= 1 << c
    }
    for (let k = 0; k < 15 && T.triangleConnectionTable[idx * 16 + k] >= 0; k += 3) tris++
  }
  return tris
}
const SHADER = (n) => \`
struct Params { n: u32, cap: u32, level: f32, _p: f32 }
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> F: array<f32>;
@group(0) @binding(2) var<storage, read> TRI: array<i32>;
@group(0) @binding(3) var<storage, read_write> COUNT: atomic<u32>;
@group(0) @binding(4) var<storage, read_write> OUT: array<vec4f>;
const VO = array<vec3u, 8>(\${Array.from({ length: 8 }, (_, c) => 'vec3u(' + T.cubeVertexOffset.slice(c * 3, c * 3 + 3).join(',') + ')').join(',')});
const EC = array<vec2u, 12>(\${Array.from({ length: 12 }, (_, e) => 'vec2u(' + T.cubeEdgeConnection.slice(e * 2, e * 2 + 2).join(',') + ')').join(',')});
fn val(p: vec3u) -> f32 { return F[(p.z * P.n + p.y) * P.n + p.x]; }
@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= vec3u(P.n - 1u))) { return; }
  var v: array<f32, 8>;
  var idx = 0u;
  for (var c = 0u; c < 8u; c++) {
    v[c] = val(id + VO[c]);
    if (v[c] <= P.level) { idx |= 1u << c; }
  }
  if (idx == 0u || idx == 255u) { return; }
  var nv = 0u;
  for (var k = 0u; k < 15u; k++) { if (TRI[idx * 16u + k] < 0) { break; } nv++; }
  // Reserve the output slots of this cell: the cells are compacted as they come.
  let base = atomicAdd(&COUNT, nv);
  if (base + nv > P.cap) { return; }
  for (var k = 0u; k < nv; k++) {
    let e = u32(TRI[idx * 16u + k]);
    let a = EC[e].x;
    let b = EC[e].y;
    let t = (P.level - v[a]) / (v[b] - v[a]);
    let p = mix(vec3f(id + VO[a]), vec3f(id + VO[b]), t);
    OUT[base + k] = vec4f(p, 1.0);
  }
}\`
self.onmessage = async (ev) => {
  const out = []
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
    const device = await adapter.requestDevice({ requiredLimits: {
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize } })
    const tri = device.createBuffer({ size: 4096 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })
    device.queue.writeBuffer(tri, 0, new Int32Array(T.triangleConnectionTable))
    for (const n of ev.data.sizes) {
      const level = ev.data.level ?? 0.5
      const f = field(n)
      const t0 = performance.now()
      const cpuTris = cpuCount(f, n, level)
      const cpuMs = performance.now() - t0
      const cap = Math.max(1024, cpuTris * 3 + 1024)
      const fbuf = device.createBuffer({ size: f.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })
      const obuf = device.createBuffer({ size: cap * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.VERTEX })
      const cbuf = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST })
      const pbuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
      const pd = new ArrayBuffer(16)
      new Uint32Array(pd, 0, 2).set([n, cap])
      new Float32Array(pd, 8, 1).set([level])
      device.queue.writeBuffer(pbuf, 0, pd)
      const tUp = performance.now()
      device.queue.writeBuffer(fbuf, 0, f)
      const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code: SHADER(n) }), entryPoint: 'main' } })
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [pbuf, fbuf, tri, cbuf, obuf].map((buffer, binding) => ({ binding, resource: { buffer } })) })
      const groups = Math.ceil((n - 1) / 4)
      const times = []
      let gpuVerts = 0
      for (let rep = 0; rep < 5; rep++) {
        device.queue.writeBuffer(cbuf, 0, new Uint32Array([0]))
        const enc = device.createCommandEncoder()
        const pass = enc.beginComputePass()
        pass.setPipeline(pipeline)
        pass.setBindGroup(0, group)
        pass.dispatchWorkgroups(groups, groups, groups)
        pass.end()
        const cread = device.createBuffer({ size: 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
        enc.copyBufferToBuffer(cbuf, 0, cread, 0, 4)
        const t1 = performance.now()
        device.queue.submit([enc.finish()])
        await cread.mapAsync(GPUMapMode.READ)
        times.push(performance.now() - t1)
        gpuVerts = new Uint32Array(cread.getMappedRange())[0]
        cread.destroy()
      }
      // Reading the whole mesh back, as the CPU-side consumers would need it.
      const bytes = gpuVerts * 16
      const vread = device.createBuffer({ size: Math.max(16, bytes), usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
      const enc = device.createCommandEncoder()
      enc.copyBufferToBuffer(obuf, 0, vread, 0, Math.max(16, bytes))
      const t2 = performance.now()
      device.queue.submit([enc.finish()])
      await vread.mapAsync(GPUMapMode.READ)
      const first = [...new Float32Array(vread.getMappedRange(0, 16))].map((x) => +x.toFixed(2))
      const readMs = performance.now() - t2
      vread.destroy()
      times.sort((a, b) => a - b)
      out.push({ n, cells: (n - 1) ** 3, cpuTris, gpuTris: gpuVerts / 3, match: gpuVerts === cpuTris * 3,
        cpuCountMs: +cpuMs.toFixed(1), gpuMsFirst: +times[times.length - 1].toFixed(1), gpuMsMedian: +times[2].toFixed(2),
        readbackMB: +(bytes / 1048576).toFixed(1), readbackMs: +readMs.toFixed(1), firstVertex: first, uploadFieldMB: +(f.byteLength / 1048576).toFixed(1) })
      void tUp
      for (const b of [fbuf, obuf, cbuf, pbuf]) b.destroy()
    }
    self.postMessage({ ok: true, out })
  } catch (e) {
    self.postMessage({ ok: false, error: String(e && e.message || e), out })
  }
}`

let app
try {
  app = await _electron.launch({
    executablePath: require('electron'), args: ['.'], cwd: APP_DIR,
    env: { ...process.env, CUEMOL_E2E: '1', CUEMOL_FRESH_PREFS: '1' }, timeout: 90000,
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  const result = await page.evaluate(([src, sizes]) => new Promise((done) => {
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })))
    w.onmessage = (ev) => done(ev.data)
    w.onerror = (e) => done({ ok: false, error: 'worker error: ' + e.message })
    w.postMessage({ sizes, level: Number(new URLSearchParams(location.search).get("x") ?? 0) || undefined })
    setTimeout(() => done({ ok: false, error: 'timed out' }), 120000)
  }), [WORKER, sizes])
  console.log(JSON.stringify(result, null, 1))
} finally {
  if (app) await app.close().catch(() => {})
}

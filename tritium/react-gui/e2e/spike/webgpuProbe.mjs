#!/usr/bin/env node
/**
 * @file e2e/spike/webgpuProbe.mjs
 * @description Spike: can the app's Electron draw with WebGPU on an
 * OffscreenCanvas inside a Web Worker? Launches the built app, starts a
 * worker from a blob in its window, and reports what the adapter offers and
 * whether a triangle drawn there reads back.
 *
 * Usage (from tritium/react-gui): node e2e/spike/webgpuProbe.mjs [--flags]
 *   --flags   also pass --enable-unsafe-webgpu --enable-features=Vulkan
 */
import { createRequire } from 'node:module'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright-core'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const require = createRequire(import.meta.url)
const extra = process.argv.includes('--flags') ? ['--enable-unsafe-webgpu', '--enable-features=Vulkan'] : []

const WORKER = `
self.onmessage = async (ev) => {
  const out = { hasGpu: 'gpu' in navigator }
  try {
    if (!out.hasGpu) throw new Error('navigator.gpu is missing in the worker')
    const t0 = performance.now()
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter) throw new Error('requestAdapter returned null')
    out.adapterMs = performance.now() - t0
    const info = adapter.info ?? (adapter.requestAdapterInfo ? await adapter.requestAdapterInfo() : {})
    out.adapter = { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description }
    out.features = [...adapter.features].sort()
    out.limits = {
      maxTextureDimension2D: adapter.limits.maxTextureDimension2D,
      maxBufferSize: adapter.limits.maxBufferSize,
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
      maxUniformBufferBindingSize: adapter.limits.maxUniformBufferBindingSize,
      maxColorAttachments: adapter.limits.maxColorAttachments,
      maxComputeWorkgroupSizeX: adapter.limits.maxComputeWorkgroupSizeX,
      maxComputeInvocationsPerWorkgroup: adapter.limits.maxComputeInvocationsPerWorkgroup,
      minUniformBufferOffsetAlignment: adapter.limits.minUniformBufferOffsetAlignment,
    }
    const t1 = performance.now()
    const device = await adapter.requestDevice()
    out.deviceMs = performance.now() - t1
    const canvas = ev.data.canvas
    const ctx = canvas.getContext('webgpu')
    if (!ctx) throw new Error('getContext("webgpu") returned null on the OffscreenCanvas')
    const format = navigator.gpu.getPreferredCanvasFormat()
    out.canvasFormat = format
    ctx.configure({ device, format, alphaMode: 'opaque' })

    const module = device.createShaderModule({ code: \`
      @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
        return vec4f(p[i], 0.0, 1.0);
      }
      @fragment fn fs() -> @location(0) vec4f { return vec4f(0.2, 0.6, 0.9, 1.0); }\` })
    const pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format }] },
    })
    // Draw to the canvas, and the same to a texture that is read back.
    const tex = device.createTexture({ size: [64, 64], format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC })
    const pipeline2 = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] },
    })
    const buf = device.createBuffer({ size: 64 * 64 * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
    const enc = device.createCommandEncoder()
    for (const [view, pl] of [[ctx.getCurrentTexture().createView(), pipeline], [tex.createView(), pipeline2]]) {
      const pass = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] })
      pass.setPipeline(pl)
      pass.draw(3)
      pass.end()
    }
    enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: 256 }, [64, 64])
    device.queue.submit([enc.finish()])
    const t2 = performance.now()
    await buf.mapAsync(GPUMapMode.READ)
    out.readbackMs = performance.now() - t2
    out.pixel = [...new Uint8Array(buf.getMappedRange()).slice(0, 4)]
    out.ok = true
  } catch (e) {
    out.ok = false
    out.error = String(e && e.message || e)
  }
  self.postMessage(out)
}`

let app
try {
  app = await _electron.launch({
    executablePath: require('electron'),
    args: ['.', ...extra],
    cwd: APP_DIR,
    env: { ...process.env, CUEMOL_E2E: '1', CUEMOL_FRESH_PREFS: '1' },
    timeout: 90000,
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  const versions = await app.evaluate(() => ({ electron: process.versions.electron, chrome: process.versions.chrome, platform: process.platform, arch: process.arch }))
  const result = await page.evaluate((src) => new Promise((done) => {
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })))
    const c = document.createElement('canvas')
    c.width = 64
    c.height = 64
    const off = c.transferControlToOffscreen()
    w.onmessage = (ev) => done(ev.data)
    w.onerror = (e) => done({ ok: false, error: 'worker error: ' + e.message })
    w.postMessage({ canvas: off }, [off])
    setTimeout(() => done({ ok: false, error: 'timed out' }), 20000)
  }), WORKER)
  const main = await page.evaluate(() => ({ mainHasGpu: 'gpu' in navigator }))
  console.log(JSON.stringify({ flags: extra, versions, ...main, worker: result }, null, 2))
} finally {
  if (app) {
    await app.close().catch(() => {})
  }
}

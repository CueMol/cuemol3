// @ts-nocheck -- SPIKE: the project has no WebGPU type definitions (@webgpu/types) yet.
/**
 * @file worker/server/gfx/spike/WebGpuSpikePeer.ts
 * @description SPIKE (not for merge). A graphics peer that draws with WebGPU,
 * to find out what the C++ side's calls need to look like for it.
 *
 * It takes the same synchronous calls as the WebGL2 peer and turns them into
 * one render pass on the canvas:
 *  - the state calls (blend, depth, cull) only record; a pipeline is made (and
 *    kept) for the state at each draw;
 *  - each uniform block upload takes a new slice of one ring buffer, and a
 *    draw binds the slices that were current when it was issued;
 *  - the pass is submitted when the view says the frame is complete (endFrame).
 *
 * It draws only the programs in wgsl.ts, on the canvas. Everything else
 * (off-screen targets, textures, picking) answers "cannot", so the C++ side
 * falls back or draws nothing.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { GfxPeer } from '@renderer/worker/server/gfx/GfxPeer';
import { PROGRAMS, PROGRAMS_GENERATED } from './wgsl';

interface Attr { loc: number; nelems: number; itype: string; offset: number; divisor: number; stride: number; integer: boolean }
interface BufEntry { vbuf: GPUBuffer; ibuf: GPUBuffer | null; attrs: Attr[]; layoutKey: string; layouts: GPUVertexBufferLayout[] }

const RING_SIZE = 8 << 20;
const align256 = (n: number) => (n + 255) & ~255;

function vertexFormat(a: Attr): GPUVertexFormat {
    const n = a.nelems;
    switch (a.itype) {
        case '21': return (n === 1 ? 'float32' : `float32x${n}`) as GPUVertexFormat;
        case '1': return (n <= 2 ? 'unorm8x2' : 'unorm8x4') as GPUVertexFormat;
        case '12': return (n <= 2 ? 'snorm16x2' : 'snorm16x4') as GPUVertexFormat;
        case '3': return (n === 1 ? 'uint32' : `uint32x${n}`) as GPUVertexFormat;
        default: throw new Error(`unknown attribute type ${a.itype}`);
    }
}

export interface SpikeStats { frames: number; draws: number; slices: number; pipelines: number; skippedDraws: number }

export class WebGpuSpikePeer implements GfxPeer {
    private readonly device: GPUDevice;
    private readonly ctx: GPUCanvasContext;
    private readonly canvas: OffscreenCanvas;
    private readonly format: GPUTextureFormat;

    private readonly modules = new Map<string, { vs: GPUShaderModule; fs: GPUShaderModule; vsEntry: string; fsEntry: string }>();
    /** Use the WGSL converted from GLSL instead of the hand-written one. */
    private readonly generated = (globalThis as any).name === 'cuemol-webgpu-gen';
    private readonly buffers = new Map<string, BufEntry>();
    private readonly pipelines = new Map<string, GPURenderPipeline>();
    private readonly bindLayouts = new Map<string, GPUBindGroupLayout>();
    private readonly bindGroups = new Map<string, GPUBindGroup>();

    private readonly ring: GPUBuffer;
    private ringOff = 0;
    private matOff = 0;
    private fogOff = 0;
    private readonly dpOff = new Map<string, number>();

    private depthTex: GPUTexture | null = null;
    private enc: GPUCommandEncoder | null = null;
    private pass: GPURenderPassEncoder | null = null;
    private clearColor: [number, number, number, number] | null = [0, 0, 0, 1];
    private viewport: [number, number, number, number] | null = null;

    private shader = '';
    private blend = true;
    private blendAdd = false;
    private depthTest = true;
    private depthWrite = true;
    private cull = false;
    private ccw = true;

    readonly stats: SpikeStats = { frames: 0, draws: 0, slices: 0, pipelines: 0, skippedDraws: 0 };
    private readonly unknown = new Set<string>();

    constructor(device: GPUDevice, canvas: OffscreenCanvas) {
        this.device = device;
        this.canvas = canvas;
        const ctx = canvas.getContext('webgpu');
        if (!ctx) throw new Error('no webgpu context on the canvas');
        this.ctx = ctx;
        this.format = navigator.gpu.getPreferredCanvasFormat();
        ctx.configure({ device, format: this.format, alphaMode: 'opaque' });
        this.ring = device.createBuffer({ size: RING_SIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        device.addEventListener('uncapturederror', (ev) => {
            console.error('[wgpu spike] ' + (ev as GPUUncapturedErrorEvent).error.message);
        });
        console.log('[wgpu spike] peer ready, canvas format ' + this.format + (this.generated ? ', generated WGSL' : ''));
        // The launch marker the E2E scripts wait for.
        console.log('shader program created OK: name=(webgpu spike)');
    }

    // --- frame ---

    private beginPass(): GPURenderPassEncoder {
        if (this.pass) return this.pass;
        const first = this.enc === null;
        if (first) this.enc = this.device.createCommandEncoder();
        const w = this.canvas.width;
        const h = this.canvas.height;
        if (!this.depthTex || this.depthTex.width !== w || this.depthTex.height !== h) {
            this.depthTex?.destroy();
            this.depthTex = this.device.createTexture({ size: [w, h], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
        }
        const clear = this.clearColor;
        this.pass = this.enc!.beginRenderPass({
            colorAttachments: [{
                view: this.ctx.getCurrentTexture().createView(),
                loadOp: clear ? 'clear' : 'load',
                storeOp: 'store',
                clearValue: clear ?? undefined,
            }],
            depthStencilAttachment: {
                view: this.depthTex.createView(),
                depthLoadOp: clear ? 'clear' : 'load',
                depthStoreOp: 'store',
                depthClearValue: 1.0,
            },
        });
        this.clearColor = null;
        if (this.viewport) this.applyViewport();
        return this.pass;
    }

    private endPass(): void {
        this.pass?.end();
        this.pass = null;
    }

    /**
     * The view has issued the whole frame. (A microtask did not do: in this
     * worker it ran after the canvas texture had expired.)
     */
    endFrame(): void {
        if (!this.enc) return;
        this.endPass();
        this.device.queue.submit([this.enc.finish()]);
        this.enc = null;
        this.ringOff = 0;
        this.stats.frames++;
    }

    private applyViewport(): void {
        const [x, y, w, h] = this.viewport!;
        const H = this.canvas.height;
        // GL's origin is the bottom left corner, WebGPU's the top left.
        const cw = Math.min(w, this.canvas.width - x);
        const ch = Math.min(h, H - y);
        if (cw > 0 && ch > 0) this.pass?.setViewport(x, H - y - ch, cw, ch, 0, 1);
    }

    private slice(data: ArrayBuffer): number {
        const off = this.ringOff;
        if (off + data.byteLength > RING_SIZE) {
            console.error('[wgpu spike] uniform ring is full');
            return 0;
        }
        this.device.queue.writeBuffer(this.ring, off, data);
        this.ringOff = off + align256(data.byteLength);
        this.stats.slices++;
        return off;
    }

    // --- shaders and uniforms ---

    createShader(name: string, _data: { [key: string]: string }): boolean {
        const prog = (this.generated ? PROGRAMS_GENERATED : PROGRAMS)[name];
        if (!prog) {
            if (!this.unknown.has(name)) {
                this.unknown.add(name);
                console.log(`[wgpu spike] no WGSL for program ${name}: it draws nothing`);
            }
            return false;
        }
        if (!this.modules.has(name)) {
            const vs = this.device.createShaderModule({ code: prog.vs, label: name + ':vs' });
            const fs = prog.fs === prog.vs ? vs : this.device.createShaderModule({ code: prog.fs, label: name + ':fs' });
            this.modules.set(name, { vs, fs, vsEntry: prog.vsEntry, fsEntry: prog.fsEntry });
            const layout = this.device.createBindGroupLayout({
                entries: [272, 80, prog.drawParamsSize].map((size, binding) => ({
                    binding,
                    visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
                    buffer: { type: 'uniform' as const, hasDynamicOffset: true, minBindingSize: size },
                })),
            });
            this.bindLayouts.set(name, layout);
            this.bindGroups.set(name, this.device.createBindGroup({
                layout,
                entries: [272, 80, prog.drawParamsSize].map((size, binding) => ({ binding, resource: { buffer: this.ring, size } })),
            }));
        }
        return true;
    }
    enableShader(shaderName: string): void { this.shader = shaderName; }
    disableShader(): void { this.shader = ''; }
    setUniformI(): void {}
    setUniformF(): void {}
    setMatrix(): void {}
    updateMatricesUBO(data: ArrayBuffer): void { this.matOff = this.slice(data); }
    updateFogUBO(data: ArrayBuffer): void { this.fogOff = this.slice(data); }
    initDrawParamsUBO(): void {}
    updateDrawParamsUBO(shaderName: string, data: ArrayBuffer): void { this.dpOff.set(shaderName, this.slice(data)); }

    // --- vertex buffers and draws ---

    createBuffer(name: string, nbytes: number, _nelems: number, nIndexBytes: number, elemInfo: string,
                 vertices: ArrayBuffer | null, indices: ArrayBuffer | null): boolean {
        if (this.buffers.has(name)) return false;
        const attrs: Attr[] = (JSON.parse(elemInfo) as any[]).map((v) => ({
            loc: Number(v.nloc), nelems: Number(v.nelems), itype: String(v.itype), offset: Number(v.npos),
            divisor: Number(v.idiv), stride: Number(v.stride) > 0 ? Number(v.stride) : nbytes / _nelems,
            integer: v.integer === '1',
        }));
        // One vertex buffer slot an attribute (all on the same GPU buffer):
        // that covers interleaved and block-wise layouts alike.
        const layouts: GPUVertexBufferLayout[] = attrs.map((a) => ({
            arrayStride: a.stride,
            stepMode: a.divisor > 0 ? 'instance' : 'vertex',
            attributes: [{ shaderLocation: a.loc, offset: 0, format: vertexFormat(a) }],
        }));
        const size = (nbytes + 3) & ~3;
        const vbuf = this.device.createBuffer({ size, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
        if (vertices) this.device.queue.writeBuffer(vbuf, 0, vertices, 0, nbytes & ~3);
        let ibuf: GPUBuffer | null = null;
        if (nIndexBytes > 0) {
            ibuf = this.device.createBuffer({ size: (nIndexBytes + 3) & ~3, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
            if (indices) this.device.queue.writeBuffer(ibuf, 0, indices, 0, nIndexBytes & ~3);
        }
        const layoutKey = attrs.map((a) => `${a.loc}:${a.nelems}:${a.itype}:${a.stride}:${a.divisor}`).join(',');
        this.buffers.set(name, { vbuf, ibuf, attrs, layoutKey, layouts });
        console.log(`[wgpu spike] buffer ${name}: ${elemInfo}`);
        return true;
    }

    private pipelineFor(buf: BufEntry, mode: number): GPURenderPipeline | null {
        const module = this.modules.get(this.shader);
        if (!module) return null;
        const topology: GPUPrimitiveTopology = mode === 4 ? 'line-list' : mode === 5 ? 'triangle-strip' : 'triangle-list';
        const key = [this.shader, topology, this.blend, this.blendAdd, this.depthTest, this.depthWrite, this.cull, this.ccw, buf.layoutKey].join('|');
        let pl = this.pipelines.get(key);
        if (!pl) {
            const over: GPUBlendState = {
                color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
                alpha: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
            };
            const add: GPUBlendState = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
            pl = this.device.createRenderPipeline({
                label: key,
                layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.bindLayouts.get(this.shader)!] }),
                vertex: { module: module.vs, entryPoint: module.vsEntry, buffers: buf.layouts },
                fragment: { module: module.fs, entryPoint: module.fsEntry, targets: [{ format: this.format, blend: this.blend ? (this.blendAdd ? add : over) : undefined }] },
                primitive: {
                    topology,
                    stripIndexFormat: topology === 'triangle-strip' && buf.ibuf ? 'uint32' : undefined,
                    cullMode: this.cull ? 'back' : 'none',
                    frontFace: this.ccw ? 'ccw' : 'cw',
                },
                depthStencil: { format: 'depth24plus', depthWriteEnabled: this.depthWrite, depthCompare: this.depthTest ? 'less-equal' : 'always' },
            });
            this.pipelines.set(key, pl);
            this.stats.pipelines++;
        }
        return pl;
    }

    drawBuffer(name: string, mode: number, nelems: number, vertices: ArrayBuffer, indices: ArrayBuffer | null,
               isUpdated: boolean, ninst: number, updOffset: number, updLength: number): void {
        const buf = this.buffers.get(name);
        if (!buf) return;
        if (isUpdated && vertices) {
            const off = updLength > 0 ? updOffset & ~3 : 0;
            const len = updLength > 0 ? (updOffset + updLength + 3 - off) & ~3 : vertices.byteLength & ~3;
            this.device.queue.writeBuffer(buf.vbuf, off, vertices, off, Math.min(len, (vertices.byteLength & ~3) - off));
            if (buf.ibuf && indices) this.device.queue.writeBuffer(buf.ibuf, 0, indices, 0, indices.byteLength & ~3);
        }
        const pl = this.pipelineFor(buf, mode);
        if (!pl) {
            this.stats.skippedDraws++;
            return;
        }
        const pass = this.beginPass();
        pass.setPipeline(pl);
        pass.setBindGroup(0, this.bindGroups.get(this.shader)!, [this.matOff, this.fogOff, this.dpOff.get(this.shader) ?? 0]);
        buf.attrs.forEach((a, slot) => pass.setVertexBuffer(slot, buf.vbuf, a.offset));
        const inst = ninst > 0 ? ninst : 1;
        if (buf.ibuf) {
            pass.setIndexBuffer(buf.ibuf, 'uint32');
            pass.drawIndexed(nelems, inst);
        } else {
            pass.draw(nelems, inst);
        }
        this.stats.draws++;
    }

    deleteBuffer(name: string): boolean {
        const buf = this.buffers.get(name);
        if (!buf) return false;
        buf.vbuf.destroy();
        buf.ibuf?.destroy();
        this.buffers.delete(name);
        return true;
    }

    // --- textures: none in the spike ---

    createTexture(): boolean { return false; }
    createDataTexture(): boolean { return false; }
    createFloatDataTexture(): boolean { return false; }
    updateFloatDataTexture(): boolean { return false; }
    bindTexture(): void {}
    unbindTexture(): void {}
    deleteTexture(): boolean { return true; }

    // --- render targets: none in the spike (the C++ side draws straight to the canvas) ---

    createFramebuffer(): boolean { return false; }
    bindFramebuffer(): void {}
    bindDefaultFramebuffer(): void {}
    clearRenderTarget(): void {}
    bindFBOTexture(): void {}
    blitDepthToDefault(): void {}
    blitDepthTo(): void {}
    readPixels(_name: string, _x: number, _y: number, w: number, h: number): Uint8Array { return new Uint8Array(w * h * 4); }
    readPixelsUInt(_name: string, _x: number, _y: number, w: number, h: number): Uint32Array { return new Uint32Array(w * h * 4); }
    deleteFramebuffer(): boolean { return true; }

    // --- state ---

    setViewport(x: number, y: number, width: number, height: number): void {
        this.viewport = [x, y, width, height];
        if (this.pass) this.applyViewport();
    }
    clear(r: number, g: number, b: number): void {
        // A clear starts a pass: WebGPU has no clear in the middle of one.
        this.endPass();
        this.clearColor = [r, g, b, 1];
        this.beginPass();
    }
    setDepthMask(enabled: boolean): void { this.depthWrite = enabled; }
    setDepthTestEnabled(enabled: boolean): void { this.depthTest = enabled; }
    setBlendEnabled(enabled: boolean): void { this.blend = enabled; }
    setBlendModeAdd(add: boolean): void { this.blendAdd = add; }
    setBlendModeVeil(): void {}
    setInvertColorBlend(): void {}
    setCullFace(enabled: boolean): void { this.cull = enabled; }
    setFrontFace(ccw: boolean): void { this.ccw = ccw; }
    setClipCapPass(): void {}
}

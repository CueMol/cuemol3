// @ts-nocheck -- SPIKE: the project has no WebGPU type definitions (@webgpu/types) yet.
/**
 * @file worker/server/gfx/spike/WebGpuSpikePeer.ts
 * @description SPIKE (not for merge). A graphics peer that draws with WebGPU,
 * to find out what the C++ side's calls need to look like for it.
 *
 * It takes the same synchronous calls as the WebGL2 peer and turns them into
 * render passes:
 *  - the state calls (blend, depth, cull) only record; a pipeline is made (and
 *    kept) for the state at each draw;
 *  - each uniform block upload takes a new slice of one ring buffer, and a
 *    draw binds the slices that were current when it was issued; uniforms set
 *    by name are gathered into a block a stage (the generator computed where);
 *  - binding a render target, or clearing, ends the pass and starts another;
 *  - everything is submitted when the view says the frame is complete.
 *
 * The WGSL is converted from the project's GLSL (wgslGenerated.ts). A program
 * that is not in it draws nothing. Not done: data textures (so the renderers
 * take their paths without the coordinate texture), the pick target, depth
 * copies, the slab caps, reading a depth texture in a pass.
 */
import type { GfxPeer } from '@renderer/worker/server/gfx/GfxPeer';
import { GENERATED } from './wgslGenerated';

interface Attr { loc: number; nelems: number; itype: string; offset: number; divisor: number; stride: number }
interface BufEntry { vbuf: GPUBuffer; ibuf: GPUBuffer | null; attrs: Attr[]; layoutKey: string; layouts: GPUVertexBufferLayout[] }
interface Target { name: string; w: number; h: number; color: GPUTexture[]; formats: GPUTextureFormat[]; depth: GPUTexture }
interface Loose { table: Record<string, { offset: number; type: string }>; data: ArrayBuffer; dirty: boolean; off: number }
interface Program {
    vs: GPUShaderModule; fs: GPUShaderModule; outputs: number;
    layout0: GPUBindGroupLayout; group0: GPUBindGroup;
    /** Group 1 (fragment stage textures) and group 2 (vertex stage textures, read by texelFetch). */
    layout1: GPUBindGroupLayout; textures: { binding: number; name: string; kind: string }[];
    layout2: GPUBindGroupLayout | null; vsTextures: { binding: number; name: string; kind: string }[];
    loose: { vert: Loose | null; frag: Loose | null };
    units: Record<string, number>;
}

const RING_SIZE = 8 << 20;
// Binding sizes in group 0: matrices, fog, draw parameters, loose (vertex), loose (fragment).
const BLOCK_SIZES = [272, 80, 256, 512, 512];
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

export class WebGpuSpikePeer implements GfxPeer {
    private readonly device: GPUDevice;
    private readonly ctx: GPUCanvasContext;
    private readonly canvas: OffscreenCanvas;
    private readonly format: GPUTextureFormat;

    private readonly programs = new Map<string, Program>();
    private readonly buffers = new Map<string, BufEntry>();
    private readonly pipelines = new Map<string, GPURenderPipeline>();
    private readonly targets = new Map<string, Target>();
    private readonly unknown = new Set<string>();
    private readonly logged = new Set<string>();
    private frameLog: string[] = [];
    private readonly readbacks: [number, number][] = [];

    private readonly ring: GPUBuffer;
    private ringOff = 0;
    private matOff = 0;
    private fogOff = 0;
    private readonly dpOff = new Map<string, number>();

    private readonly sampler: GPUSampler;
    private readonly dummy: GPUTextureView;
    private readonly nearest: GPUSampler;
    private readonly dummyFloat: GPUTextureView;
    private readonly dataTextures = new Map<string, { tex: GPUTexture; w: number; h: number; ncomp: number; rgba: Float32Array }>();
    /** What bindFBOTexture put on each texture unit. */
    private readonly units: (GPUTextureView | null)[] = [];
    /** The resource each unit's texture belongs to: a unit must not outlive it. */
    private readonly unitOwner: string[] = [];

    private canvasDepth: GPUTexture | null = null;
    private enc: GPUCommandEncoder | null = null;
    private pass: GPURenderPassEncoder | null = null;
    /** The bound render target; null is the canvas. */
    private target: Target | null = null;
    private passFormats: GPUTextureFormat[] = [];
    private clearColor: [number, number, number, number] | null = [0, 0, 0, 1];
    private viewport: [number, number, number, number] | null = null;

    private shader = '';
    private blend = true;
    private blendAdd = false;
    private depthTest = true;
    private depthWrite = true;
    private cull = false;
    private ccw = true;

    readonly stats = { frames: 0, draws: 0, slices: 0, passes: 0, skippedDraws: 0 };
    private widenMs = 0;
    private widenCount = 0;

    constructor(device: GPUDevice, canvas: OffscreenCanvas) {
        this.device = device;
        this.canvas = canvas;
        const ctx = canvas.getContext('webgpu');
        if (!ctx) throw new Error('no webgpu context on the canvas');
        this.ctx = ctx;
        this.format = navigator.gpu.getPreferredCanvasFormat();
        ctx.configure({ device, format: this.format, alphaMode: 'opaque' });
        this.ring = device.createBuffer({ size: RING_SIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
        this.dummy = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
        this.nearest = device.createSampler();
        this.dummyFloat = device.createTexture({ size: [1, 1], format: 'rgba32float', usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
        device.addEventListener('uncapturederror', (ev) => {
            console.error('[wgpu spike] ' + (ev as GPUUncapturedErrorEvent).error.message);
        });
        console.log('[wgpu spike] peer ready, canvas format ' + this.format);
        // The launch marker the E2E scripts wait for.
        console.log('shader program created OK: name=(webgpu spike)');
    }

    // --- frame and passes ---

    private beginPass(): GPURenderPassEncoder {
        if (this.pass) return this.pass;
        if (!this.enc) {
            this.device.pushErrorScope('validation');
            this.enc = this.device.createCommandEncoder();
        }
        const clear = this.clearColor;
        this.clearColor = null;
        let views: GPUTextureView[];
        let depth: GPUTexture;
        if (this.target) {
            views = this.target.color.map((t) => t.createView());
            this.passFormats = this.target.formats;
            depth = this.target.depth;
        } else {
            const w = this.canvas.width;
            const h = this.canvas.height;
            if (!this.canvasDepth || this.canvasDepth.width !== w || this.canvasDepth.height !== h) {
                this.canvasDepth?.destroy();
                this.canvasDepth = this.device.createTexture({ size: [w, h], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
            }
            views = [this.ctx.getCurrentTexture().createView()];
            this.passFormats = [this.format];
            depth = this.canvasDepth;
        }
        this.frameLog.push(`pass on ${this.target ? this.target.name + ' ' + this.passFormats.join('+') : 'canvas'}, clear ${clear ? clear.join(',') : 'no'}`);
        this.pass = this.enc.beginRenderPass({
            colorAttachments: views.map((view) => ({
                view, loadOp: clear ? 'clear' : 'load', storeOp: 'store', clearValue: clear ?? undefined,
            })),
            depthStencilAttachment: {
                view: depth.createView(), depthLoadOp: clear ? 'clear' : 'load', depthStoreOp: 'store', depthClearValue: 1.0,
            },
        });
        this.stats.passes++;
        // A render target is drawn over its whole size (as the GL peer sets
        // the viewport when it binds one); the canvas takes the view's.
        if (!this.target && this.viewport) this.applyViewport();
        return this.pass;
    }

    private endPass(): void {
        this.pass?.end();
        this.pass = null;
    }

    endFrame(): void {
        if (!this.enc) return;
        this.endPass();
        // SPIKE measurement (what an asynchronous pick would cost): every few
        // frames copy one texel of a target into a buffer and time how long
        // the mapping takes, in milliseconds and in frames.
        this.frameLog = [];
        let rb: GPUBuffer | null = null;
        const first = this.targets.values().next().value as Target | undefined;
        if (first && this.stats.frames % 6 === 0 && this.readbacks.length < 400) {
            rb = this.device.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
            const bpp = first.formats[0] === 'rgba16float' ? 8 : 4;
            this.enc.copyTextureToBuffer({ texture: first.color[0], origin: [first.w >> 1, first.h >> 1] },
                { buffer: rb, bytesPerRow: 256 }, [1, 1]);
            void bpp;
        }
        this.device.queue.submit([this.enc.finish()]);
        this.enc = null;
        if (rb) {
            const t0 = performance.now();
            const f0 = this.stats.frames;
            const buf = rb;
            void buf.mapAsync(GPUMapMode.READ).then(() => {
                this.readbacks.push([performance.now() - t0, this.stats.frames - f0]);
                buf.destroy();
                if (this.readbacks.length % 50 === 0) {
                    const ms = this.readbacks.map((r) => r[0]).sort((x, y) => x - y);
                    const fr = this.readbacks.map((r) => r[1]).sort((x, y) => x - y);
                    const q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
                    console.log(`[wgpu spike] readback of one texel, ${ms.length} samples: median ${q(ms, 0.5).toFixed(2)} ms, ` +
                        `90% ${q(ms, 0.9).toFixed(2)} ms, max ${ms[ms.length - 1].toFixed(2)} ms; ` +
                        `frames later: median ${q(fr, 0.5)}, 90% ${q(fr, 0.9)}, max ${fr[fr.length - 1]}`);
                }
            });
        }
        void this.device.popErrorScope().then((e) => {
            if (e && !this.logged.has(e.message)) {
                this.logged.add(e.message);
                console.error('[wgpu spike] frame error: ' + e.message);
            }
        });
        this.ringOff = 0;
        this.stats.frames++;
        if (this.stats.frames % 300 === 0) {
            const s = this.stats;
            console.log(`[wgpu spike] stats: per frame ${(s.draws / 300).toFixed(1)} draws, ${(s.slices / 300).toFixed(1)} uniform slices, ` +
                `${(s.passes / 300).toFixed(1)} passes; ${this.pipelines.size} pipelines, ${s.skippedDraws} draws skipped; ` +
                `${this.widenCount} coordinate uploads, ${(this.widenMs / Math.max(1, this.widenCount)).toFixed(3)} ms each`);
            s.draws = s.slices = s.passes = 0;
        }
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
        if (off + align256(data.byteLength) + 1024 > RING_SIZE) {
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
        if (this.programs.has(name)) return true;
        const gen = GENERATED[name];
        if (!gen) {
            if (!this.unknown.has(name)) {
                this.unknown.add(name);
                console.log(`[wgpu spike] no WGSL for program ${name}: it draws nothing`);
            }
            return false;
        }
        const dev = this.device;
        const vs = dev.createShaderModule({ code: gen.vs.code, label: name + ':vs' });
        const fs = dev.createShaderModule({ code: gen.fs.code, label: name + ':fs' });
        const layout0 = dev.createBindGroupLayout({
            entries: BLOCK_SIZES.map((_size, binding) => ({
                binding,
                visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
                buffer: { type: 'uniform' as const, hasDynamicOffset: true },
            })),
        });
        const group0 = dev.createBindGroup({
            layout: layout0,
            entries: BLOCK_SIZES.map((size, binding) => ({ binding, resource: { buffer: this.ring, size } })),
        });
        const textures = gen.fs.textures as { binding: number; name: string; kind: string }[];
        const layout1 = dev.createBindGroupLayout({
            entries: textures.map((t) => t.kind === 'image'
                ? { binding: t.binding, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' as const } }
                : { binding: t.binding, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' as const } }),
        });
        // A data texture is 32 bit float: not filterable, read texel by texel.
        const vsTextures = gen.vs.textures as { binding: number; name: string; kind: string }[];
        const layout2 = vsTextures.length === 0 ? null : dev.createBindGroupLayout({
            entries: vsTextures.map((t) => t.kind === 'image'
                ? { binding: t.binding, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'unfilterable-float' as const } }
                : { binding: t.binding, visibility: GPUShaderStage.VERTEX, sampler: { type: 'non-filtering' as const } }),
        });
        const loose = (g: any): Loose | null => g.looseSize > 0
            ? { table: g.loose, data: new ArrayBuffer(Math.max(g.looseSize, 16)), dirty: true, off: 0 }
            : null;
        this.programs.set(name, {
            vs, fs, outputs: gen.fs.outputs, layout0, group0, layout1, textures, layout2, vsTextures,
            loose: { vert: loose(gen.vs), frag: loose(gen.fs) }, units: {},
        });
        console.log(`[wgpu spike] program ${name} made`);
        return true;
    }
    enableShader(shaderName: string): void { this.shader = shaderName; }
    disableShader(): void { this.shader = ''; }

    /** A uniform set by name: a sampler's texture unit, or a member of a stage's loose block. */
    private setLoose(shaderName: string, name: string, values: ArrayLike<number>, isInt: boolean): void {
        const prog = this.programs.get(shaderName);
        if (!prog) return;
        if (prog.textures.some((t) => t.name === name) || prog.vsTextures.some((t) => t.name === name)) {
            prog.units[name] = values[0];
            return;
        }
        for (const l of [prog.loose.vert, prog.loose.frag]) {
            const m = l?.table[name];
            if (!l || !m) continue;
            const asInt = isInt || m.type === 'int' || m.type.startsWith('ivec');
            const view = asInt ? new Int32Array(l.data, m.offset, values.length) : new Float32Array(l.data, m.offset, values.length);
            view.set(values as any);
            l.dirty = true;
        }
    }
    setUniformI(shaderName: string, name: string, ...values: number[]): void { this.setLoose(shaderName, name, values, true); }
    setUniformF(shaderName: string, name: string, ...values: number[]): void { this.setLoose(shaderName, name, values, false); }
    setMatrix(shaderName: string, name: string, array: Float32Array): void { this.setLoose(shaderName, name, array, false); }
    updateMatricesUBO(data: ArrayBuffer): void { this.matOff = this.slice(data); }
    updateFogUBO(data: ArrayBuffer): void { this.fogOff = this.slice(data); }
    initDrawParamsUBO(): void {}
    updateDrawParamsUBO(shaderName: string, data: ArrayBuffer): void { this.dpOff.set(shaderName, this.slice(data)); }

    // --- vertex buffers and draws ---

    createBuffer(name: string, nbytes: number, nelems: number, nIndexBytes: number, elemInfo: string,
                 vertices: ArrayBuffer | null, indices: ArrayBuffer | null): boolean {
        if (this.buffers.has(name)) return false;
        const attrs: Attr[] = (JSON.parse(elemInfo) as any[]).map((v) => ({
            loc: Number(v.nloc), nelems: Number(v.nelems), itype: String(v.itype), offset: Number(v.npos),
            divisor: Number(v.idiv), stride: Number(v.stride) > 0 ? Number(v.stride) : nbytes / nelems,
        }));
        // One vertex buffer slot an attribute (all on the same GPU buffer):
        // that covers interleaved and block-wise layouts alike.
        const layouts: GPUVertexBufferLayout[] = attrs.map((a) => ({
            arrayStride: a.stride,
            stepMode: a.divisor > 0 ? 'instance' : 'vertex',
            attributes: [{ shaderLocation: a.loc, offset: 0, format: vertexFormat(a) }],
        }));
        const vbuf = this.device.createBuffer({ size: (nbytes + 3) & ~3, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
        if (vertices) this.device.queue.writeBuffer(vbuf, 0, vertices, 0, nbytes & ~3);
        let ibuf: GPUBuffer | null = null;
        if (nIndexBytes > 0) {
            ibuf = this.device.createBuffer({ size: (nIndexBytes + 3) & ~3, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
            if (indices) this.device.queue.writeBuffer(ibuf, 0, indices, 0, nIndexBytes & ~3);
        }
        const layoutKey = attrs.map((a) => `${a.loc}:${a.nelems}:${a.itype}:${a.stride}:${a.divisor}`).join(',');
        this.buffers.set(name, { vbuf, ibuf, attrs, layoutKey, layouts });
        return true;
    }

    private pipelineFor(prog: Program, buf: BufEntry, mode: number): GPURenderPipeline {
        const topology: GPUPrimitiveTopology = mode === 4 ? 'line-list' : mode === 5 ? 'triangle-strip' : 'triangle-list';
        const depthWrite = this.depthTest && this.depthWrite;
        const key = [this.shader, topology, this.blend, this.blendAdd, this.depthTest, depthWrite, this.cull, this.ccw,
            this.passFormats.join('+'), buf.layoutKey].join('|');
        let pl = this.pipelines.get(key);
        if (!pl) {
            const over: GPUBlendState = {
                color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
                alpha: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
            };
            const add: GPUBlendState = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
            const layouts = [prog.layout0, prog.layout1];
            if (prog.layout2) layouts.push(prog.layout2);
            pl = this.device.createRenderPipeline({
                label: key,
                layout: this.device.createPipelineLayout({ bindGroupLayouts: layouts }),
                vertex: { module: prog.vs, entryPoint: 'main', buffers: buf.layouts },
                fragment: {
                    module: prog.fs, entryPoint: 'main',
                    // A target the program has no output for is left as it is.
                    targets: this.passFormats.map((format, i) => i < prog.outputs
                        ? { format, blend: this.blend && i === 0 ? (this.blendAdd ? add : over) : undefined }
                        : { format, writeMask: 0 }),
                },
                primitive: {
                    topology,
                    stripIndexFormat: topology === 'triangle-strip' && buf.ibuf ? 'uint32' : undefined,
                    cullMode: this.cull ? 'back' : 'none',
                    frontFace: this.ccw ? 'ccw' : 'cw',
                },
                depthStencil: { format: 'depth24plus', depthWriteEnabled: depthWrite, depthCompare: this.depthTest ? 'less-equal' : 'always' },
            });
            this.pipelines.set(key, pl);
        }
        return pl;
    }

    drawBuffer(name: string, mode: number, nelems: number, vertices: ArrayBuffer, indices: ArrayBuffer | null,
               isUpdated: boolean, ninst: number, updOffset: number, updLength: number): void {
        const buf = this.buffers.get(name);
        if (!buf) return;
        if (isUpdated && vertices) {
            const off = updLength > 0 ? updOffset & ~3 : 0;
            const end = updLength > 0 ? (updOffset + updLength + 3) & ~3 : vertices.byteLength & ~3;
            this.device.queue.writeBuffer(buf.vbuf, off, vertices, off, Math.min(end, vertices.byteLength & ~3) - off);
            if (buf.ibuf && indices) this.device.queue.writeBuffer(buf.ibuf, 0, indices, 0, indices.byteLength & ~3);
        }
        const prog = this.programs.get(this.shader);
        if (!prog) {
            this.stats.skippedDraws++;
            return;
        }
        if (!this.logged.has(this.shader + name)) {
            this.logged.add(this.shader + name);
            console.log(`[wgpu spike] first draw ${this.shader} ${name}: mode ${mode}, ${nelems} elems, ${ninst} instances, indexed ${!!buf.ibuf}, layout ${buf.layoutKey}, offsets ${buf.attrs.map((a) => a.offset).join('/')}`);
        }
        const pass = this.beginPass();
        pass.setPipeline(this.pipelineFor(prog, buf, mode));
        for (const l of [prog.loose.vert, prog.loose.frag]) {
            if (l?.dirty) {
                l.off = this.slice(l.data.slice(0));
                l.dirty = false;
            }
        }
        pass.setBindGroup(0, prog.group0, [this.matOff, this.fogOff, this.dpOff.get(this.shader) ?? 0,
            prog.loose.vert?.off ?? 0, prog.loose.frag?.off ?? 0]);
        pass.setBindGroup(1, this.device.createBindGroup({
            layout: prog.layout1,
            entries: prog.textures.map((t) => ({
                binding: t.binding,
                resource: t.kind === 'image' ? (this.units[prog.units[t.name] ?? 0] ?? this.dummy) : this.sampler,  // a sampler nobody set reads unit 0, as in GL
            })),
        }));
        if (prog.layout2) {
            pass.setBindGroup(2, this.device.createBindGroup({
                layout: prog.layout2,
                entries: prog.vsTextures.map((t) => ({
                    binding: t.binding,
                    resource: t.kind === 'image' ? (this.units[prog.units[t.name] ?? 0] ?? this.dummyFloat) : this.nearest,
                })),
            }));
        }
        buf.attrs.forEach((a, slot) => pass.setVertexBuffer(slot, buf.vbuf, a.offset));
        const inst = ninst > 0 ? ninst : 1;
        if (buf.ibuf) {
            pass.setIndexBuffer(buf.ibuf, 'uint32');
            pass.drawIndexed(nelems, inst);
        } else {
            pass.draw(nelems, inst);
        }
        this.stats.draws++;
        this.frameLog.push(`  draw ${this.shader} on ${this.target ? this.target.name : 'canvas'} depthTest ${this.depthTest} depthWrite ${this.depthWrite} blend ${this.blend} cull ${this.cull} elems ${nelems}`);
    }

    deleteBuffer(name: string): boolean {
        const buf = this.buffers.get(name);
        if (!buf) return false;
        buf.vbuf.destroy();
        buf.ibuf?.destroy();
        this.buffers.delete(name);
        return true;
    }

    // --- textures: the float data texture only (atom coordinates) ---

    createTexture(): boolean { return false; }
    createDataTexture(): boolean { return false; }
    createFloatDataTexture(name: string, width: number, height: number, ncomp: number): boolean {
        if (this.dataTextures.has(name)) return false;
        // WebGPU has no three-channel float texture: it is kept as RGBA and
        // every upload is widened on the CPU.
        const tex = this.device.createTexture({
            size: [width, height], format: 'rgba32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        this.dataTextures.set(name, { tex, w: width, h: height, ncomp, rgba: new Float32Array(width * height * 4) });
        return true;
    }
    updateFloatDataTexture(name: string, data: ArrayBuffer): boolean {
        const t = this.dataTextures.get(name);
        if (!t) return false;
        const t0 = performance.now();
        const src = new Float32Array(data);
        const n = t.w * t.h;
        const dst = t.rgba;
        for (let i = 0, s = 0, d = 0; i < n; i++, s += t.ncomp, d += 4) {
            dst[d] = src[s];
            dst[d + 1] = src[s + 1];
            dst[d + 2] = src[s + 2];
        }
        this.device.queue.writeTexture({ texture: t.tex }, dst, { bytesPerRow: t.w * 16 }, [t.w, t.h]);
        this.widenMs += performance.now() - t0;
        this.widenCount++;
        return true;
    }
    bindTexture(name: string, texUnit: number): void {
        const t = this.dataTextures.get(name);
        this.units[texUnit] = t ? t.tex.createView() : null;
        this.unitOwner[texUnit] = t ? name : '';
    }
    unbindTexture(): void {}
    deleteTexture(name: string): boolean {
        this.unitOwner.forEach((owner, i) => { if (owner === name) this.units[i] = null; });
        this.dataTextures.get(name)?.tex.destroy();
        this.dataTextures.delete(name);
        return true;
    }

    // --- render targets ---

    createFramebuffer(name: string, width: number, height: number, flags: number): boolean {
        // RT_COLOR_RGBA32UI (the pick target): not in the spike.
        if (flags & 0x20) return false;
        const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC;
        const formats: GPUTextureFormat[] = [(flags & 0x10) ? 'rgba16float' : 'rgba8unorm'];
        if (flags & 0x08) formats.push('rgba16float');
        if (flags & 0x40) formats.push('rgba8unorm');
        const size = [Math.max(1, width), Math.max(1, height)];
        this.targets.set(name, {
            name, w: size[0], h: size[1], formats,
            color: formats.map((format) => this.device.createTexture({ size, format, usage })),
            depth: this.device.createTexture({ size, format: 'depth24plus', usage }),
        });
        return true;
    }
    bindFramebuffer(name: string): void {
        this.endPass();
        this.target = this.targets.get(name) ?? null;
    }
    bindDefaultFramebuffer(): void {
        this.endPass();
        this.target = null;
    }
    clearRenderTarget(r: number, g: number, b: number, a: number): void {
        // A clear starts a pass: WebGPU has none in the middle of one.
        this.endPass();
        this.clearColor = [r, g, b, a];
        this.beginPass();
    }
    bindFBOTexture(name: string, which: string, texUnit: number): void {
        const t = this.targets.get(name);
        if (!t) return;
        // A depth texture needs its own kind of binding: left out here.
        const tex = which === 'color' ? t.color[0] : which === 'normal' ? t.color[1] : which === 'material' ? t.color[2] : null;
        this.units[texUnit] = tex ? tex.createView() : null;
        this.unitOwner[texUnit] = tex ? name : '';
    }
    blitDepthToDefault(): void {}
    blitDepthTo(): void {}
    readPixels(_name: string, _x: number, _y: number, w: number, h: number): Uint8Array { return new Uint8Array(w * h * 4); }
    readPixelsUInt(_name: string, _x: number, _y: number, w: number, h: number): Uint32Array { return new Uint32Array(w * h * 4); }
    deleteFramebuffer(name: string): boolean {
        const t = this.targets.get(name);
        if (!t) return true;
        if (this.target === t) this.bindDefaultFramebuffer();
        // A unit still pointing at this target would put a destroyed texture
        // into the next bind group, and that invalidates the whole frame.
        this.unitOwner.forEach((owner, i) => { if (owner === name) this.units[i] = null; });
        t.color.forEach((c) => c.destroy());
        t.depth.destroy();
        this.targets.delete(name);
        return true;
    }

    // --- state ---

    setViewport(x: number, y: number, width: number, height: number): void {
        this.viewport = [x, y, width, height];
        if (this.pass && !this.target) this.applyViewport();
    }
    clear(r: number, g: number, b: number): void {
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

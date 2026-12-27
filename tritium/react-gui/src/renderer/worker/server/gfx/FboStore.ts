/**
 * @file worker/server/gfx/FboStore.ts
 * @description Off-screen render-target (FBO) resource table for GfxManager.
 *
 * Peer-side implementation of the C++ gfx::RenderTarget abstraction
 * (EcRenderTarget), used by off-screen rendering / GTAO / SMAA / image export.
 * Mirrors the OpenGL OcRenderTarget implementation. Owns the `_fbo_data` table
 * keyed by the FBO names C++ assigns; each entry holds the framebuffer plus
 * its color / depth / normal attachment textures and size.
 *
 * GfxManager composes one of these and forwards its peer-API framebuffer
 * methods (createFramebuffer / beginPass / copyDepth / bindFBOTexture /
 * requestReadPixels / deleteFramebuffer) here; the public method names stay on GfxManager's
 * prototype for the C++ peer.
 *
 * Console signposts ("createFramebuffer OK") are E2E launch markers and are
 * intentionally preserved.
 */

/**
 * RenderTarget flag bits, mirroring gfx::RTFlags (src/gfx/RenderTarget.hpp).
 * Passed verbatim across N-API as the `flags` argument to createFramebuffer.
 */
// RT_COLOR_RGBA8 (0x01) is the implicit default color format (no flag check
// needed -- it is the else branch of the RGBA16F test below).
const RT_DEPTH_TEX = 0x02;
const RT_COLOR_NEAREST = 0x04;
const RT_NORMAL_RGBA16F = 0x08;
const RT_COLOR_RGBA16F = 0x10;
const RT_COLOR_RGBA32UI = 0x20;
const RT_MATERIAL_RGBA8 = 0x40;

type GL = WebGL2RenderingContext;

interface FboEntry {
    fbo: WebGLFramebuffer;
    colorTex: WebGLTexture;
    depthTex: WebGLTexture | null;
    normalTex: WebGLTexture | null;
    /** MRT material attachment 2 (RGBA8), with the normal one only. */
    materialTex: WebGLTexture | null;
    /** Color attachment 0 is RGBA32UI (GPU ID-buffer pick target). */
    integer: boolean;
    w: number;
    h: number;
}

/**
 * Resource table for off-screen framebuffer objects.
 *
 * Depends on bindCanvas-time state: the GL context, the canvas (default
 * framebuffer dimensions) and whether EXT_color_buffer_float is available
 * (float attachments require it). These are injected via setContext once
 * bindCanvas has acquired them.
 */
export class FboStore {
    // Off-screen render targets keyed by C++ FBO name.
    private _fbo_data: { [key: string]: FboEntry } = {};

    private _gl!: GL;

    /**
     * The context was lost and restored: every GL object went with the old
     * one. Forget them; the addon makes what it uses again, under the same
     * names.
     */
    forgetAll(): void {
        this._fbo_data = {};
        this._readbacks.clear();
        this._images.clear();
    }
    private _canvas: any = null;

    // Read-backs asked for and not taken yet, by ticket.
    private _readbacks = new Map<number, Uint32Array>();
    private _images = new Map<number, Uint8Array>();
    private _lastTicket = 0;

    // True when EXT_color_buffer_float is available; required to render to
    // RGBA16F color/normal attachments (GTAO MRT normal, float jitter
    // accumulator). When false, float framebuffers fail FBO completeness and
    // the AO path degrades.
    private _floatColorAvailable = false;

    /**
     * Inject the WebGL2 context, canvas, and bindCanvas-time capability flags
     * once bindCanvas has acquired them.
     */
    setContext(gl: GL, canvas: any, floatColorAvailable: boolean): void {
        this._gl = gl;
        this._canvas = canvas;
        this._floatColorAvailable = floatColorAvailable;
    }

    /**
     * Create an off-screen FBO. `flags` is a gfx::RTFlags bitmask:
     *   RT_COLOR_RGBA16F (0x10) -> RGBA16F color attachment 0 (else RGBA8)
     *   RT_COLOR_NEAREST (0x04) -> NEAREST color filtering (else LINEAR)
     *   RT_DEPTH_TEX     (0x02) -> sampleable DEPTH24_STENCIL8 depth texture
     *   RT_NORMAL_RGBA16F(0x08) -> RGBA16F MRT normal at color attachment 1
     *   RT_MATERIAL_RGBA8(0x40) -> RGBA8 MRT material at color attachment 2
     *                              (with RT_NORMAL_RGBA16F only)
     * Float (RGBA16F) attachments require EXT_color_buffer_float. Returns
     * false if the framebuffer is incomplete.
     */
    createFramebuffer(name: string, width: number, height: number, flags: number): boolean {
        const gl = this._gl;
        if (name in this._fbo_data) {
            console.log(`createFramebuffer: ${name} already exists --> reuse`);
            return true;
        }

        const colorFloat = (flags & RT_COLOR_RGBA16F) !== 0;
        const colorInt = (flags & RT_COLOR_RGBA32UI) !== 0;
        const nearest = (flags & RT_COLOR_NEAREST) !== 0 || colorInt;
        const wantDepth = (flags & RT_DEPTH_TEX) !== 0;
        const wantNormal = (flags & RT_NORMAL_RGBA16F) !== 0;
        const wantMaterial = wantNormal && (flags & RT_MATERIAL_RGBA8) !== 0;
        // Integer textures are not filterable: always NEAREST.
        const colorFilter = nearest ? gl.NEAREST : gl.LINEAR;

        if ((colorFloat || wantNormal) && !this._floatColorAvailable) {
            console.error(
                `createFramebuffer ${name}: float attachment requested but ` +
                `EXT_color_buffer_float is unavailable`);
            return false;
        }

        const fbo = gl.createFramebuffer()!;
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);

        // Color attachment 0 (RGBA8, RGBA16F or RGBA32UI).
        const colorTex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, colorTex);
        if (colorInt) {
            // Unsigned-integer ID target; core WebGL2 color-renderable.
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, width, height, 0,
                          gl.RGBA_INTEGER, gl.UNSIGNED_INT, null);
        } else if (colorFloat) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0,
                          gl.RGBA, gl.FLOAT, null);
        } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0,
                          gl.RGBA, gl.UNSIGNED_BYTE, null);
        }
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, colorFilter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, colorFilter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0,
                                gl.TEXTURE_2D, colorTex, 0);

        // MRT normal attachment 1 (RGBA16F), for the GTAO geometry normals.
        // NEAREST: normals are packed data and must not be interpolated.
        let normalTex: WebGLTexture | null = null;
        if (wantNormal) {
            normalTex = gl.createTexture()!;
            gl.bindTexture(gl.TEXTURE_2D, normalTex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0,
                          gl.RGBA, gl.FLOAT, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1,
                                    gl.TEXTURE_2D, normalTex, 0);
        }

        // MRT material attachment 2 (RGBA8), the material of each pixel's lit
        // colour for the Fast GI composite. NEAREST: packed data.
        let materialTex: WebGLTexture | null = null;
        if (wantMaterial) {
            materialTex = gl.createTexture()!;
            gl.bindTexture(gl.TEXTURE_2D, materialTex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0,
                          gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2,
                                    gl.TEXTURE_2D, materialTex, 0);
        }

        // Depth attachment (sampleable), only when RT_DEPTH_TEX is set.
        //
        // DEPTH24_STENCIL8: the slab cap passes count in the stencil of the
        // scene target. Sampling is unaffected: DEPTH_STENCIL_TEXTURE_MODE
        // defaults to DEPTH_COMPONENT, so the GTAO passes read the depth in .r.
        let depthTex: WebGLTexture | null = null;
        if (wantDepth) {
            depthTex = gl.createTexture()!;
            gl.bindTexture(gl.TEXTURE_2D, depthTex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH24_STENCIL8, width, height, 0,
                          gl.DEPTH_STENCIL, gl.UNSIGNED_INT_24_8, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT,
                                    gl.TEXTURE_2D, depthTex, 0);
        }

        gl.drawBuffers(wantMaterial
            ? [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]
            : wantNormal
                ? [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]
                : [gl.COLOR_ATTACHMENT0]);

        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, null);

        if (status !== gl.FRAMEBUFFER_COMPLETE) {
            console.error(`createFramebuffer ${name} incomplete: 0x${status.toString(16)}`);
            gl.deleteTexture(colorTex);
            if (normalTex) gl.deleteTexture(normalTex);
            if (materialTex) gl.deleteTexture(materialTex);
            if (depthTex) gl.deleteTexture(depthTex);
            gl.deleteFramebuffer(fbo);
            return false;
        }

        this._fbo_data[name] = {
            fbo, colorTex, depthTex, normalTex, materialTex, integer: colorInt,
            w: width, h: height,
        };
        console.log(`createFramebuffer OK: ${name} ${width}x${height} ` +
                    `color=${colorInt ? 'RGBA32UI' : colorFloat ? 'RGBA16F' : 'RGBA8'} ` +
                    `depth=${depthTex !== null} normal=${normalTex !== null} ` +
                    `material=${materialTex !== null}`);
        return true;
    }

    /**
     * Start a pass on the named target ('' = the canvas): the draws that
     * follow go to it, with the viewport on all of it, after the clears asked
     * for. What is not cleared is kept.
     *
     * The clear color is for color attachment 0 only. The MRT normal one is
     * cleared to the (0,0,0) sentinel: a plain gl.clear would paint the clear
     * color into every draw buffer, and the GTAO pass, which reads
     * dot(n,n) > 0.5 as a stored normal, would then shade or occlude pixels no
     * geometry covers.
     */
    beginPass(name: string, clearColor: boolean, clearDepth: boolean,
              r: number, g: number, b: number, a: number): void {
        const gl = this._gl;
        if (name === '') {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, this._canvas.width, this._canvas.height);
            if (clearColor) gl.clearColor(r, g, b, a);
            const mask = (clearColor ? gl.COLOR_BUFFER_BIT : 0)
                       | (clearDepth ? gl.DEPTH_BUFFER_BIT : 0);
            if (mask !== 0) gl.clear(mask);
            return;
        }
        const info = this._fbo_data[name];
        if (!info) throw `framebuffer ${name} not found`;
        gl.bindFramebuffer(gl.FRAMEBUFFER, info.fbo);
        gl.viewport(0, 0, info.w, info.h);
        if (clearColor) {
            if (info.integer) {
                // gl.clear() does not apply to integer draw buffers (INVALID_OPERATION
                // in WebGL2): clear the ID target to 0 = "nothing drawn".
                gl.clearBufferuiv(gl.COLOR, 0, new Uint32Array([0, 0, 0, 0]));
            } else {
                gl.clearBufferfv(gl.COLOR, 0, [r, g, b, a]);
            }
            if (info.normalTex) gl.clearBufferfv(gl.COLOR, 1, [0.0, 0.0, 0.0, 0.0]);
            // (0,0,0,0) = no material: the composite uses the scene light.
            if (info.materialTex) gl.clearBufferfv(gl.COLOR, 2, [0.0, 0.0, 0.0, 0.0]);
        }
        if (clearDepth && info.depthTex) gl.clearBufferfv(gl.DEPTH, 0, [1.0]);
    }

    /**
     * Bind an FBO attachment ('color' | 'depth' | 'normal' | 'material') as a sampler
     * texture on the given texture unit.
     */
    bindFBOTexture(name: string, which: string, texUnit: number): void {
        const gl = this._gl;
        const info = this._fbo_data[name];
        if (!info) throw `framebuffer ${name} not found`;
        const tex = which === 'depth' ? info.depthTex
                  : which === 'normal' ? info.normalTex
                  : which === 'material' ? info.materialTex
                  : info.colorTex;
        if (!tex) return;
        gl.activeTexture(gl.TEXTURE0 + texUnit);
        gl.bindTexture(gl.TEXTURE_2D, tex);
    }

    /**
     * Copy the depth of target src into target dst (same size, same format).
     * Between passes: it leaves the canvas bound.
     */
    copyDepth(src: string, dst: string): void {
        const gl = this._gl;
        const s = this._fbo_data[src];
        const d = this._fbo_data[dst];
        if (!s || !d) return;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, s.fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, d.fbo);
        gl.blitFramebuffer(0, 0, s.w, s.h, 0, 0, d.w, d.h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    /**
     * Read back an RGBA sub-rectangle of the named FBO's color attachment 0
     * (bottom-left origin) as w*h*4 bytes, to be taken with takeReadPixels.
     * Returns the ticket (> 0), or 0 for an unknown target. In two steps for
     * the same reason as requestReadPixelsUInt.
     */
    requestReadPixels(name: string, x: number, y: number, w: number, h: number): number {
        const gl = this._gl;
        const info = this._fbo_data[name];
        if (!info) return 0;
        const buf = new Uint8Array(w * h * 4);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, info.fbo);
        gl.readBuffer(gl.COLOR_ATTACHMENT0);
        gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        // An image is large: keep the one that is being exported and no more.
        this._images.clear();
        this._images.set(++this._lastTicket, buf);
        return this._lastTicket;
    }

    /** The pixels of a request, once; null for a ticket that is not known. */
    takeReadPixels(ticket: number): Uint8Array | null {
        const buf = this._images.get(ticket) ?? null;
        this._images.delete(ticket);
        return buf;
    }

    /**
     * Read back an RGBA32UI sub-rectangle of the named FBO's color attachment
     * 0 (bottom-left origin) as w*h*4 uint32 values, to be taken with
     * takeReadPixelsUInt. Returns the ticket (> 0), or 0 for an unknown or
     * non-integer target. WebGL2 reads at once, so the texels are there as
     * soon as this returns; the two steps are the form a peer that can only
     * read back asynchronously needs.
     */
    requestReadPixelsUInt(name: string, x: number, y: number, w: number, h: number): number {
        const gl = this._gl;
        const info = this._fbo_data[name];
        if (!info || !info.integer) return 0;
        const buf = new Uint32Array(w * h * 4);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, info.fbo);
        gl.readBuffer(gl.COLOR_ATTACHMENT0);
        gl.readPixels(x, y, w, h, gl.RGBA_INTEGER, gl.UNSIGNED_INT, buf);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        // A request that is never taken must not pile up (a Map keeps the
        // order of insertion: drop the oldest).
        while (this._readbacks.size >= 8) {
            this._readbacks.delete(this._readbacks.keys().next().value as number);
        }
        this._readbacks.set(++this._lastTicket, buf);
        return this._lastTicket;
    }

    /** The texels of a request, once; null for a ticket that is not known. */
    takeReadPixelsUInt(ticket: number): Uint32Array | null {
        const buf = this._readbacks.get(ticket) ?? null;
        this._readbacks.delete(ticket);
        return buf;
    }

    /** Delete the named FBO and its attachments. */
    deleteFramebuffer(name: string): boolean {
        const gl = this._gl;
        const info = this._fbo_data[name];
        if (!info) return false;
        gl.deleteTexture(info.colorTex);
        if (info.normalTex) gl.deleteTexture(info.normalTex);
        if (info.materialTex) gl.deleteTexture(info.materialTex);
        if (info.depthTex) gl.deleteTexture(info.depthTex);
        gl.deleteFramebuffer(info.fbo);
        delete this._fbo_data[name];
        return true;
    }
}

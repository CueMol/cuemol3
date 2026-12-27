/**
 * @file worker/server/gfx_manager.ts
 * @description WebGL2 rendering backend for the Worker thread.
 *
 * `GfxManager` is the JS-side peer of the C++ display context: the native
 * renderer calls into it to compile shaders, upload vertex/index buffers and
 * textures, and issue draw calls against a single shared OffscreenCanvas.
 * It also owns the per-view `requestAnimationFrame` render loop.
 *
 * The methods of `GfxPeer` (gfx/GfxPeer.ts) are the peer API invoked from C++
 * via `bindPeer`; the interface pins their names and signatures. GfxManager OWNS a set of
 * collaborator objects (one per concern) and the peer methods are thin
 * forwarders to them, so the peer-API surface stays on GfxManager's prototype
 * verbatim while the resource-table / render-loop / GL-state logic lives in:
 *   - gfx/ShaderStore.ts    -- shader programs + shared/per-shader UBOs
 *   - gfx/BufferStore.ts    -- VAO/VBO/IBO sets and draw calls
 *   - gfx/TextureStore.ts   -- 2D textures (data textures, SMAA lookups)
 *   - gfx/FboStore.ts       -- off-screen render targets (GTAO/SMAA/export)
 *   - gfx/ViewLoopController -- the per-view rAF loop + idle pump + crash fwd
 *   - gfx/glState.ts        -- the draw state (gfx::RenderState) and its GL calls
 */
import { ShaderStore } from '@renderer/worker/server/gfx/ShaderStore';
import { BufferStore } from '@renderer/worker/server/gfx/BufferStore';
import { TextureStore } from '@renderer/worker/server/gfx/TextureStore';
import { FboStore } from '@renderer/worker/server/gfx/FboStore';
import { ViewLoopController } from '@renderer/worker/server/gfx/ViewLoopController';
import * as glState from '@renderer/worker/server/gfx/glState';
import type { GfxPeer } from '@renderer/worker/server/gfx/GfxPeer';


/**
 * WebGL2 renderer peer bound to a single shared OffscreenCanvas.
 *
 * Holds the GL resource tables (delegated to the ShaderStore / BufferStore /
 * TextureStore / FboStore collaborators) keyed by the names the C++ side
 * assigns, and drives one `requestAnimationFrame` loop per active view (via
 * ViewLoopController). Only one view renders at a time (single canvas), so
 * `activateView` stops the other loops.
 */
export class GfxManager implements GfxPeer {
    // Resource-table collaborators (OWNED by GfxManager). The peer methods
    // below forward to these; the GL context is injected in bindCanvas.
    private readonly shaders = new ShaderStore();
    private readonly buffers = new BufferStore();
    private readonly textures = new TextureStore();
    private readonly fbos = new FboStore();
    private readonly viewLoop: ViewLoopController;

    private cuemol: any;
    private _sceMgr: any;
    private _canvas: any = null;
    private bound_views: number[] = [];

    // Last known logical canvas size (CSS pixels), updated by WorkerService.resized.
    // Used to sync the size to newly activated views.
    private _logicalW: number = 0;
    private _logicalH: number = 0;

    private _context!: WebGL2RenderingContext;
    private readonly _renderState = new glState.RenderStateTracker();
    // Float colour render targets (EXT_color_buffer_float), known at bindCanvas.
    private _floatColorTarget = false;

    /**
     * @param cuemol - the native addon root
     * @param afterIdle - runs each frame after the C++ timer pump, so work
     *   that timer advanced (animation playback) can be observed before the
     *   frame is drawn
     */
    constructor(cuemol: any, afterIdle?: () => void) {
        this.cuemol = cuemol;
        this._sceMgr = this.cuemol.getService('SceneManager');
        this.viewLoop = new ViewLoopController(
            this.cuemol, this._sceMgr,
            (vid: number) => this.bound_views.includes(vid),
            afterIdle,
        );
    }

    /**
     * One-time WebGL2 init: acquire the context from the transferred
     * OffscreenCanvas, set up depth-test / blending, create the shared UBOs,
     * and bind the first view as a C++ render peer. Throws if already bound
     * (the canvas can only be transferred once).
     */
    bindCanvas(canvas: any, view_id: number, dpr: number | null = null): void {
        if (this._canvas !== null) {
            throw Error('already bound to canvas');
        }
        this._canvas = canvas;
        // antialias: false -- the off-screen frame pipeline owns antialiasing
        // (post-process FXAA/SMAA and/or temporal jitter; default aa_method is
        // fxaa), so a multisampled default framebuffer adds no visible benefit.
        // The context attribute is fixed at creation and cannot follow
        // aa_method, so the legacy direct path (AO / aa_method / jitter all
        // off) is left without any geometry AA -- pick a post-AA method
        // instead of relying on MSAA.
        this._context = canvas.getContext('webgl2', { antialias: false });
        this._initContext();

        // A lost context comes back (the GPU process restarted, the driver was
        // reset): without preventDefault the browser never restores it.
        canvas.addEventListener('webglcontextlost', (e: Event) => {
            e.preventDefault();
            this._onContextLost();
        });
        canvas.addEventListener('webglcontextrestored', () => this._onContextRestored());

        const view = this._sceMgr.invokeMethod('getView', view_id);

        if (dpr !== null) {
            console.log('bindCanvas dpr=', dpr);
            view.invokeMethod('setSclFac', dpr, dpr);
        }

        this.cuemol.bindPeer(view, this);
        this.bound_views.push(view_id);

    }

    /**
     * The state a new context needs before anything is drawn. Run for the
     * first context and again for each restored one.
     */
    private _initContext(): void {
        const canvas = this._canvas;
        const gl = this._context;
        // Required for rendering to RGBA16F color/normal attachments (GTAO MRT
        // normal buffer, float jitter accumulator). Acquire once; without it the
        // off-screen AO float framebuffers are incomplete.
        const floatColorExt = gl.getExtension('EXT_color_buffer_float');
        console.log('EXT_color_buffer_float =', floatColorExt !== null);
        this._floatColorTarget = floatColorExt !== null;

        // Wire the GL context (and FBO capability flags) into the collaborators.
        this.shaders.setContext(gl);
        this.buffers.setContext(gl);
        this.textures.setContext(gl);
        this.fbos.setContext(gl, canvas, floatColorExt !== null);

        gl.depthFunc(gl.LEQUAL);
        this._renderState.reset(gl);

        this.createUBO();
    }

    /** The view that was being drawn when the context was lost. */
    private _lostActiveView: number | null = null;

    private _onContextLost(): void {
        console.warn('WebGL context lost');
        // Nothing can be drawn until it is back: a draw would only make
        // objects that do not exist.
        const active = this.viewLoop.activeViewIds();
        this._lostActiveView = active.length > 0 ? active[0] : null;
        for (const vid of active) this.stopViewLoop(vid);
    }

    private _onContextRestored(): void {
        console.warn('WebGL context restored');
        // Every GL object went with the old context.
        this.shaders.forgetAll();
        this.buffers.forgetAll();
        this.textures.forgetAll();
        this.fbos.forgetAll();
        this._initContext();
        // The addon makes its resources again as it uses them, and each view
        // forgets what it kept from earlier frames.
        for (const vid of this.bound_views) {
            try {
                this._sceMgr.invokeMethod('getView', vid).invokeMethod('deviceRestored');
            } catch (e) {
                console.warn(`deviceRestored: view ${vid}:`, e);
            }
        }
        const vid = this._lostActiveView;
        this._lostActiveView = null;
        if (vid !== null && this.bound_views.includes(vid)) this.activateView(vid);
    }

    /**
     * Lose the WebGL context and have it restored, as a GPU reset does
     * (WEBGL_lose_context). For checking that the view comes back; resolves
     * when it has been restored.
     */
    simulateDeviceLoss(): Promise<boolean> {
        const ext = this._context?.getExtension('WEBGL_lose_context');
        if (!ext) return Promise.resolve(false);
        return new Promise((resolve) => {
            const canvas = this._canvas;
            const onLost = (): void => {
                canvas.removeEventListener('webglcontextlost', onLost);
                // Restoring is only allowed once the loss has been delivered.
                setTimeout(() => ext.restoreContext(), 0);
            };
            const onRestored = (): void => {
                canvas.removeEventListener('webglcontextrestored', onRestored);
                // After this class's own handler (added first) has run.
                setTimeout(() => resolve(true), 0);
            };
            canvas.addEventListener('webglcontextlost', onLost);
            canvas.addEventListener('webglcontextrestored', onRestored);
            ext.loseContext();
        });
    }

    get canvas(): any {
        return this._canvas;
    }

    /** Bind an additional view as a render peer on the already-bound canvas. */
    addView(view_id: number, dpr: number): void {
        if (this._canvas === null) {
            throw Error('not bound to canvas');
        }
        const view = this._sceMgr.invokeMethod('getView', view_id);
        if (dpr !== null) {
            console.log('addView dpr=', dpr);
            view.invokeMethod('setSclFac', dpr, dpr);
        }
        this.cuemol.bindPeer(view, this);
        this.bound_views.push(view_id);
    }

    /** Stop a view's render loop and drop it from the bound-views list. */
    removeView(view_id: number): void {
        this.stopViewLoop(view_id);
        this.bound_views = this.bound_views.filter((x: number) => x !== view_id);
    }

    /**
     * Start the `requestAnimationFrame` render loop for a view. Each frame
     * calls `checkAndUpdateScenes`; an existing loop for the same view is
     * cancelled first. No-op if the view is not bound.
     */
    startViewLoop(view_id: number): void {
        this.viewLoop.startViewLoop(view_id);
    }

    /** Cancel a view's `requestAnimationFrame` render loop, if running. */
    stopViewLoop(view_id: number): void {
        this.viewLoop.stopViewLoop(view_id);
    }

    /**
     * Store the logical canvas size (CSS pixels) so that newly activated views
     * can be synced to the correct dimensions.  Called by WorkerService.resized.
     */
    setLogicalSize(w: number, h: number): void {
        this._logicalW = w;
        this._logicalH = h;
    }

    /**
     * Activate the given view for rendering on the single shared canvas.
     * - Stops all other view loops (single-canvas: one renderer at a time).
     * - Syncs the canvas logical size to the view via sizeChanged so that a
     *   newly added view knows the correct viewport dimensions.
     * - Forces an unconditional redraw via redraw() so that tab switches and
     *   new-scene activations immediately show the correct content even when
     *   the view's dirty flag is not set.
     * No-op if view_id is not in bound_views.
     */
    activateView(view_id: number): void {
        if (!this.bound_views.includes(view_id)) {
            console.warn(`activateView: view ${view_id} not in bound_views, skipping`);
            return;
        }
        // Sync View::m_bActive: only the activated view is active
        for (const vid of this.bound_views) {
            const v = this._sceMgr.invokeMethod('getView', vid);
            v.setProp('active', vid === view_id);
        }
        // Single-canvas: stop all other active loops
        for (const vid of this.viewLoop.activeViewIds()) {
            if (vid !== view_id) this.stopViewLoop(vid);
        }
        // Sync size and force redraw when logical size is known
        if (this._logicalW > 0 && this._logicalH > 0) {
            const view = this._sceMgr.invokeMethod('getView', view_id);
            view.invokeMethod('sizeChanged', this._logicalW, this._logicalH);
            view.invokeMethod('redraw');
        }
        this.startViewLoop(view_id);
    }

    //////////
    // UBO

    /**
     * Create the two shared uniform buffer objects bound for every shader:
     * the MVP matrices block (binding point 0) and the lighting/fog block
     * (binding point 1).
     */
    createUBO(): void {
        this.shaders.createUBO();
    }

    //////////
    // Program objects

    toShaderTypeID(name: string): number {
        return this.shaders.toShaderTypeID(name);
    }

    /**
     * Peer API. Compile and link a shader program from a map of
     * `{ 'vertex' | 'fragment': source }` and register it under `name`.
     * Reuses an already-registered program; returns false on compile/link
     * failure. Also wires the MatricesBlock / FogBlock / DrawParamsBlock
     * uniform blocks to their binding points.
     */
    createShader(name: string, data: { [key: string]: string }): boolean {
        return this.shaders.createShader(name, data);
    }

    deleteShader(shader_name: string): boolean {
        return this.shaders.deleteShader(shader_name);
    }

    enableShader(shader_name: string): void {
        this.shaders.enableShader(shader_name);
    }

    disableShader(): void {
        this.shaders.disableShader();
    }

    setUniformI(shader_name: string, name: string, ...values: number[]): void {
        this.shaders.setUniformI(shader_name, name, ...values);
    }

    setUniformF(shader_name: string, name: string, ...values: number[]): void {
        this.shaders.setUniformF(shader_name, name, ...values);
    }

    setMatrix(shader_name: string, name: string, array: Float32Array): void {
        this.shaders.setMatrix(shader_name, name, array);
    }

    setViewport(x: number, y: number, width: number, height: number): void {
        const gl = this._context;
        gl.viewport(x, y, width, height);
    }

    updateMatricesUBO(data: ArrayBuffer): void {
        this.shaders.updateMatricesUBO(data);
    }

    updateFogUBO(data: ArrayBuffer): void {
        this.shaders.updateFogUBO(data);
    }

    // allocate per-shader DrawParamsBlock UBO (binding point 2)
    initDrawParamsUBO(shader_name: string, size: number): void {
        this.shaders.initDrawParamsUBO(shader_name, size);
    }

    // upload data to per-shader DrawParamsBlock UBO (binding point 2)
    updateDrawParamsUBO(shader_name: string, data: ArrayBuffer): void {
        this.shaders.updateDrawParamsUBO(shader_name, data);
    }

    /** Peer API. What this backend can do (asked when a view is bound). */
    getCaps(): { floatColorTarget: boolean; compute: boolean } {
        return { floatColorTarget: this._floatColorTarget, compute: false };
    }

    /** Peer API. The frame is complete; a WebGL2 canvas shows it by itself. */
    endFrame(): void {}

    //////////
    // Draw state

    /**
     * Make the given draw state (gfx::RenderState::pack()) the current one.
     * Only what differs from the state the context is in reaches GL.
     */
    setRenderState(bits: number): void {
        this._renderState.set(this._context, bits);
    }

    /** Clear the stencil of the bound target to 0 (before a slab cap count). */
    clearStencil(): void {
        glState.clearStencil(this._context);
    }

    //////////
    // Buffer

    /**
     * Peer API. Create a VAO + vertex buffer (and optional index buffer)
     * under `name`, configuring vertex attributes from the JSON
     * `elem_info_str` (per-attribute location / type / size / divisor).
     * Returns false if `name` is already taken.
     */
    createBuffer(name: string, nsize: number, num_elems: number,
                 nsize_index: number, elem_info_str: string,
                 array_buf: any | null = null,
                 index_buf: any | null = null): boolean {
        return this.buffers.createBuffer(name, nsize, num_elems, nsize_index,
                                         elem_info_str, array_buf, index_buf);
    }

    /**
     * Peer API. Issue a draw call for buffer `id`: optionally re-upload the
     * vertex/index data, then draw with the GL primitive matching `nmode`
     * (4=LINES, 5=TRIANGLE_STRIP, else TRIANGLES), instanced when `ninst>0`.
     *
     * @remarks Re-upload is gated by the C++ side's `isUpdated`
     * is set; otherwise data is re-uploaded every frame.
     */
    drawBuffer(id: string, nmode: number, nelems: number,
        array_buf: any, index_buf: any, isUpdated: boolean, ninst: number,
        upd_offset: number = 0, upd_length: number = 0): void {
        this.buffers.drawBuffer(id, nmode, nelems, array_buf, index_buf, isUpdated, ninst,
            upd_offset, upd_length);
    }

    deleteBuffer(id: string): boolean {
        return this.buffers.deleteBuffer(id);
    }

    //////////
    // Texture

    /**
     * Peer API. Create a single-channel (R8) 2D texture under `name` from
     * `array_buf`, with clamp-to-edge wrapping and nearest filtering.
     * Returns false if `name` is already taken.
     */
    createTexture(name: string, width: number, height: number, array_buf: any): boolean {
        return this.textures.createTexture(name, width, height, array_buf);
    }

    /**
     * API: create an immutable lookup texture (SMAA AreaTex/SearchTex).
     * ncomp 1 -> R8/RED, ncomp 2 -> RG8/RG. linear selects LINEAR vs NEAREST
     * filtering (NEAREST is mandatory for the SMAA search texture). Always
     * clamp-to-edge. Returns false if `name` is already taken.
     */
    createDataTexture(name: string, width: number, height: number, ncomp: number,
                      linear: boolean, array_buf: any): boolean {
        return this.textures.createDataTexture(name, width, height, ncomp, linear, array_buf);
    }

    /**
     * API: create a mutable float data texture (RGB32F, NEAREST, clamp-to-edge)
     * for per-atom coordinate lookup from vertex shaders. ncomp is limited to 3.
     * Returns false if `name` is taken or the component count is unsupported.
     */
    createFloatDataTexture(name: string, width: number, height: number,
                           ncomp: number): boolean {
        return this.textures.createFloatDataTexture(name, width, height, ncomp);
    }

    updateFloatDataTexture(name: string, array_buf: any): boolean {
        return this.textures.updateFloatDataTexture(name, array_buf);
    }

    bindTexture(name: string, texUnit: number): void {
        this.textures.bindTexture(name, texUnit);
    }

    unbindTexture(): void {
        this.textures.unbindTexture();
    }

    deleteTexture(name: string): boolean {
        return this.textures.deleteTexture(name);
    }

    //////////
    // Off-screen render target (framebuffer object)
    //
    // Peer API for the C++ gfx::RenderTarget abstraction (EcRenderTarget),
    // used by off-screen rendering / image export. Mirrors the OpenGL
    // OcRenderTarget implementation. `flags` bit 0x02 (RT_DEPTH_TEX) requests a
    // sampleable depth attachment. The implementation lives in gfx/FboStore.ts;
    // these peer methods forward to it.

    // create an off-screen FBO. `flags` is a gfx::RTFlags bitmask:
    ///   RT_COLOR_RGBA16F (0x10) -> RGBA16F color attachment 0 (else RGBA8)
    ///   RT_COLOR_NEAREST (0x04) -> NEAREST color filtering (else LINEAR)
    ///   RT_DEPTH_TEX     (0x02) -> sampleable DEPTH24_STENCIL8 depth texture
    ///   RT_NORMAL_RGBA16F(0x08) -> RGBA16F MRT normal at color attachment 1
    /// Float (RGBA16F) attachments require EXT_color_buffer_float. Returns false
    /// if the framebuffer is incomplete.
    createFramebuffer(name: string, width: number, height: number, flags: number): boolean {
        return this.fbos.createFramebuffer(name, width, height, flags);
    }

    // start a pass on the named FBO ('' = the canvas), with its clears.
    beginPass(name: string, clearColor: boolean, clearDepth: boolean,
              r: number, g: number, b: number, a: number): void {
        this.fbos.beginPass(name, clearColor, clearDepth, r, g, b, a);
    }

    // bind an FBO attachment ('color' | 'depth' | 'normal') as a sampler
    /// texture on the given texture unit.
    bindFBOTexture(name: string, which: string, texUnit: number): void {
        this.fbos.bindFBOTexture(name, which, texUnit);
    }

    // copy the depth of FBO src into FBO dst.
    copyDepth(src: string, dst: string): void {
        this.fbos.copyDepth(src, dst);
    }

    // read back an RGBA sub-rectangle of the named FBO's color attachment 0
    // (bottom-left origin; an exported image), in two steps: ask, then take.
    requestReadPixels(name: string, x: number, y: number, w: number, h: number): number {
        return this.fbos.requestReadPixels(name, x, y, w, h);
    }

    takeReadPixels(ticket: number): Uint8Array | null {
        return this.fbos.takeReadPixels(ticket);
    }


    // read back an RGBA32UI sub-rectangle of the named FBO's color attachment
    // 0 (the GPU ID-buffer pick), in two steps: ask, then take by ticket.
    requestReadPixelsUInt(name: string, x: number, y: number, w: number, h: number): number {
        return this.fbos.requestReadPixelsUInt(name, x, y, w, h);
    }

    takeReadPixelsUInt(ticket: number): Uint32Array | null {
        return this.fbos.takeReadPixelsUInt(ticket);
    }

    /**
     * Resolves when every read-back asked for so far can be taken. WebGL2
     * reads at once, so there is nothing to wait for.
     */
    readbacksSettled(): Promise<void> {
        return Promise.resolve();
    }

    // delete the named FBO and its attachments.
    deleteFramebuffer(name: string): boolean {
        return this.fbos.deleteFramebuffer(name);
    }
};

/**
 * @file worker/server/gfx/GfxPeer.ts
 * @description What the C++ addon calls on its JS graphics peer.
 *
 * The addon draws by calling these methods on the object bound to a view
 * (`cuemol.bindPeer`), synchronously and by name. The names are listed on the
 * C++ side in `tritium/core/cxx_src/PeerApi.hpp`; `gfxManagerContract.test.ts`
 * holds this interface to that list, and `GfxManager implements GfxPeer` holds
 * the WebGL2 implementation to this interface.
 *
 * Resources (buffers, textures, framebuffers, shaders) are named by strings
 * the C++ side makes up. They belong to the peer, not to a view: the addon
 * deletes one when its C++ owner goes, whichever views still exist. A `create*` returns false when it could not make the
 * resource; the other calls return nothing the addon reads, except the two
 * read-backs.
 */

export interface GfxPeer {
    // --- shaders and uniforms ---

    /** Compile and link a program from `{ vertex, fragment }` sources. */
    createShader(name: string, data: { [key: string]: string }): boolean;
    /** The last shader object that used the program is gone. */
    deleteShader(shaderName: string): boolean;
    enableShader(shaderName: string): void;
    disableShader(): void;
    setUniformI(shaderName: string, name: string, ...values: number[]): void;
    setUniformF(shaderName: string, name: string, ...values: number[]): void;
    /** A 4x4 (16 floats) or 3x3 (9 floats) matrix uniform. */
    setMatrix(shaderName: string, name: string, array: Float32Array): void;
    /** The shared matrices block (binding 0). */
    updateMatricesUBO(data: ArrayBuffer): void;
    /** The shared fog and light block (binding 1). */
    updateFogUBO(data: ArrayBuffer): void;
    /** The per-program draw parameter block (binding 2). */
    initDrawParamsUBO(shaderName: string, size: number): void;
    updateDrawParamsUBO(shaderName: string, data: ArrayBuffer): void;

    // --- vertex buffers and draws ---

    /** `elemInfo` is the JSON attribute layout; the buffers are written by C++. */
    createBuffer(name: string, nbytes: number, nelems: number, nIndexBytes: number,
                 elemInfo: string, vertices: ArrayBuffer | null, indices: ArrayBuffer | null): boolean;
    drawBuffer(name: string, mode: number, nelems: number, vertices: ArrayBuffer,
               indices: ArrayBuffer | null, isUpdated: boolean, ninst: number,
               updOffset: number, updLength: number): void;
    deleteBuffer(name: string): boolean;

    // --- textures ---

    createTexture(name: string, width: number, height: number, data: ArrayBuffer): boolean;
    createDataTexture(name: string, width: number, height: number, ncomp: number,
                      linear: boolean, data: ArrayBuffer): boolean;
    createFloatDataTexture(name: string, width: number, height: number, ncomp: number): boolean;
    updateFloatDataTexture(name: string, data: ArrayBuffer): boolean;
    bindTexture(name: string, texUnit: number): void;
    unbindTexture(): void;
    deleteTexture(name: string): boolean;

    // --- render targets ---

    /** `flags` is a gfx::RTFlags bitmask. */
    createFramebuffer(name: string, width: number, height: number, flags: number): boolean;
    /** `which` is 'color', 'depth', 'normal' or 'material'. */
    bindFBOTexture(name: string, which: string, texUnit: number): void;
    /** As the UInt pair below, for the RGBA bytes of an 8-bit target (w*h*4). */
    requestReadPixels(name: string, x: number, y: number, w: number, h: number): number;
    takeReadPixels(ticket: number): Uint8Array | null;
    /**
     * Ask for the texels of an integer target; the ticket (> 0, or 0 when it
     * cannot be read) takes them once they are there (null until then).
     */
    requestReadPixelsUInt(name: string, x: number, y: number, w: number, h: number): number;
    takeReadPixelsUInt(ticket: number): Uint32Array | null;
    deleteFramebuffer(name: string): boolean;

    // --- frame and passes ---

    /**
     * The draws that follow go to this target ('' = the canvas), up to the next
     * beginPass. What is not cleared is kept; the color is for attachment 0.
     */
    beginPass(name: string, clearColor: boolean, clearDepth: boolean,
              r: number, g: number, b: number, a: number): void;
    /** Between passes: copy the depth of a target into another. */
    copyDepth(src: string, dst: string): void;
    /** The frame is complete. */
    endFrame(): void;

    // --- capabilities ---

    /**
     * What this backend can do, asked once when a view is bound:
     * float colour render targets (jitter accumulation, AO, veils) and
     * compute shaders.
     */
    getCaps(): { floatColorTarget: boolean; compute: boolean };

    // --- state ---

    setViewport(x: number, y: number, width: number, height: number): void;
/**
     * The draw state of the draws that follow, as gfx::RenderState::pack()
     * gives it (decoded in glState.ts).
     */
    setRenderState(bits: number): void;
    /** Clear the stencil of the bound target to 0 (before a slab cap count). */
    clearStencil(): void;
}

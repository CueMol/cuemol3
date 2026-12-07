/**
 * @file worker/server/gfx/glState.ts
 * @description Stateless WebGL2 global-state toggles used by GfxManager.
 *
 * These are pure functions over a WebGL2RenderingContext: each one issues a
 * small fixed sequence of GL state calls and holds no state of its own. The
 * peer-invoked GfxManager methods (setCullFace / setFrontFace /
 * setInvertColorBlend / setDepthTestEnabled / setBlendEnabled /
 * setBlendModeAdd) forward to these so the toggle logic lives in one place
 * while the peer-API surface stays on GfxManager's prototype.
 *
 * The exact GL call sequences are pinned by gfxManagerDrawState.test.ts.
 */

type GL = WebGL2RenderingContext;

/** Toggle face culling (GL_CULL_FACE). Used by edge/silhouette rendering. */
export function setCullFace(gl: GL, enabled: boolean): void {
    if (enabled) gl.enable(gl.CULL_FACE);
    else gl.disable(gl.CULL_FACE);
}

/** Set front-face winding (true=CCW, false=CW). */
export function setFrontFace(gl: GL, bCCW: boolean): void {
    gl.frontFace(bCCW ? gl.CCW : gl.CW);
}

/**
 * Toggle inverted-color blend (ROP) used by the center mark.
 *
 * WebGL2 has no logic-op, so emulate via blendFuncSeparate. RGB inverts
 * against the destination color (matches OcDisplayContext); alpha passes the
 * source through so the framebuffer alpha stays opaque -- the canvas is
 * created with premultipliedAlpha: true, so an alpha=0 fragment would be
 * composited as fully transparent and the inverted RGB lost.
 */
export function setInvertColorBlend(gl: GL, bInv: boolean): void {
    if (bInv) {
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(
            gl.ONE_MINUS_DST_COLOR, gl.ZERO,
            gl.ONE, gl.ZERO,
        );
    } else {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }
}

/**
 * Toggle the depth test (GL_DEPTH_TEST). The off-screen post-process passes
 * (AO composite / FXAA) draw a fullscreen triangle that must not be
 * depth-rejected, so they disable it and re-enable it afterwards.
 */
export function setDepthTestEnabled(gl: GL, enabled: boolean): void {
    if (enabled) gl.enable(gl.DEPTH_TEST);
    else gl.disable(gl.DEPTH_TEST);
}

/**
 * Toggle color blending (GL_BLEND). Data-only fullscreen passes whose alpha
 * carries data (SMAA edges/weights) must run with blending off.
 */
export function setBlendEnabled(gl: GL, enabled: boolean): void {
    if (enabled) gl.enable(gl.BLEND);
    else gl.disable(gl.BLEND);
}

/**
 * Select the blend function: additive (ONE, ONE) when add is true, otherwise
 * restore the default over-blend (SRC_ALPHA, ONE_MINUS_SRC_ALPHA). Used by
 * temporal-jitter accumulation; the caller restores the default before normal
 * UI/overlay drawing.
 */
export function setBlendModeAdd(gl: GL, add: boolean): void {
    if (add) gl.blendFunc(gl.ONE, gl.ONE);
    else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
}

/**
 * GL state of the slab cap passes of a surface (gfx::ClipCapPrim; the modes
 * are DisplayContext::CAP_*).
 * 1 = count: clear the stencil, write neither colour nor depth, no depth
 *     test / culling, invert the stencil bit under every fragment. The
 *     stencil is cleared here, per renderer, so no bit of an earlier cap
 *     (left where its paint pass failed the depth test) is carried over.
 * 3 = count the winding: as 1, but a front face increments the stencil and
 *     a back face decrements it (wrapping), so overlapping closed parts with
 *     outward faces count as one solid (the tube-like renderers).
 * 2 = paint: normal colour / depth, pass only where the stencil is not 0.
 * 0 = back to normal drawing (face culling stays off; the caller sets it).
 */
export function setClipCapPass(gl: GL, mode: number): void {
    if (mode === 1 || mode === 3) {
        gl.enable(gl.STENCIL_TEST);
        gl.stencilMask(0xff);
        gl.clearStencil(0);
        gl.clear(gl.STENCIL_BUFFER_BIT);
        gl.colorMask(false, false, false, false);
        gl.depthMask(false);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.stencilFunc(gl.ALWAYS, 0, 0xff);
        if (mode === 1) {
            gl.stencilOp(gl.KEEP, gl.INVERT, gl.INVERT);
        } else {
            // winding: + front, - back (a mirrored model turns +k into -k,
            // still not 0)
            gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.INCR_WRAP, gl.INCR_WRAP);
            gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.DECR_WRAP, gl.DECR_WRAP);
        }
    } else if (mode === 2) {
        gl.colorMask(true, true, true, true);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        // any count but 0 (INVERT leaves 0 or 0xff)
        gl.stencilFunc(gl.NOTEQUAL, 0, 0xff);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    } else {
        gl.colorMask(true, true, true, true);
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.disable(gl.STENCIL_TEST);
    }
}

/**
 * Select the veil composite blend (true): colour SRC_ALPHA /
 * ONE_MINUS_SRC_ALPHA, alpha ONE / ONE_MINUS_SRC_ALPHA, so the source alpha
 * (the veil coverage 1 - T) weighs the colour and adds to the background's
 * coverage. false restores the default over-blend.
 */
export function setBlendModeVeil(gl: GL, veil: boolean): void {
    if (veil) gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
}

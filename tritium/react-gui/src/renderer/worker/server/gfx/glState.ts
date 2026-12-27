/**
 * @file worker/server/gfx/glState.ts
 * @description The WebGL2 side of gfx::RenderState: the fixed-function state of
 * the draws that follow (blend, depth, culling, the stencil stage of a slab
 * cap), given as one packed number.
 *
 * libcuemol2 hands over the whole state at once (RenderState::pack() in
 * src/gfx/RenderState.hpp). `RenderStateTracker` remembers the state the GL
 * context is in and issues only the calls for what differs, so a pass that
 * sets a state the context already has costs no GL call. Nothing else in the
 * worker changes these GL states.
 *
 * The bit layout and the GL calls per field are pinned by
 * gfxManagerDrawState.test.ts.
 */

type GL = WebGL2RenderingContext;

/** RenderState::BlendMode. The function is kept while blending is off. */
export const BLEND_OVER = 0;
export const BLEND_ADD = 1;
export const BLEND_VEIL = 2;
export const BLEND_INVERT = 3;

/** RenderState::Stencil: the stages of the slab cap of a section. */
export const STENCIL_OFF = 0;
export const STENCIL_COUNT = 1;
export const STENCIL_PAINT = 2;
export const STENCIL_COUNT_WINDING = 3;

/** A decoded gfx::RenderState. */
export interface RenderState {
    blend: boolean;
    blendMode: number;
    depthTest: boolean;
    depthWrite: boolean;
    cull: boolean;
    frontCCW: boolean;
    stencil: number;
}

/**
 * Decode RenderState::pack(): bit 0 blend, bits 1-2 blendMode, bit 3 depthTest,
 * bit 4 depthWrite, bit 5 cull, bit 6 frontCCW, bits 7-8 stencil.
 */
export function unpackRenderState(bits: number): RenderState {
    return {
        blend: (bits & 1) !== 0,
        blendMode: (bits >> 1) & 3,
        depthTest: (bits & (1 << 3)) !== 0,
        depthWrite: (bits & (1 << 4)) !== 0,
        cull: (bits & (1 << 5)) !== 0,
        frontCCW: (bits & (1 << 6)) !== 0,
        stencil: (bits >> 7) & 3,
    };
}

/** RenderState(): the state a context starts in (blend over, depth on, no cull). */
export const INITIAL_RENDER_STATE = 1 | (1 << 3) | (1 << 4) | (1 << 6);

function setCap(gl: GL, cap: number, on: boolean): void {
    if (on) gl.enable(cap);
    else gl.disable(cap);
}

/**
 * The blend function of a mode.
 * - INVERT (the centre mark): WebGL2 has no logic-op, so the colour inverts
 *   against the destination and the alpha passes the source through. The
 *   canvas is composited premultiplied, so an alpha of 0 would lose the
 *   inverted colour.
 * - VEIL: the source alpha weighs the colour and adds to the coverage of the
 *   background.
 */
function applyBlendMode(gl: GL, mode: number): void {
    if (mode === BLEND_ADD) gl.blendFunc(gl.ONE, gl.ONE);
    else if (mode === BLEND_VEIL) gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    else if (mode === BLEND_INVERT) gl.blendFuncSeparate(gl.ONE_MINUS_DST_COLOR, gl.ZERO, gl.ONE, gl.ZERO);
    else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
}

/**
 * The stencil stage of a slab cap (gfx::ClipCapPrim).
 * - COUNT: write the stencil only (no colour), inverting one bit under every
 *   fragment.
 * - COUNT_WINDING: as COUNT, but a front face increments and a back face
 *   decrements (wrapping), so overlapping closed parts with outward faces
 *   count as one solid. A mirrored model turns +k into -k, still not 0.
 * - PAINT: draw only where the count is not 0.
 * The depth and culling state of a stage are fields of their own, set by
 * ClipCapPrim together with the stage.
 */
function applyStencil(gl: GL, stencil: number): void {
    if (stencil === STENCIL_OFF) {
        gl.disable(gl.STENCIL_TEST);
        gl.colorMask(true, true, true, true);
        return;
    }
    gl.enable(gl.STENCIL_TEST);
    if (stencil === STENCIL_PAINT) {
        gl.colorMask(true, true, true, true);
        gl.stencilFunc(gl.NOTEQUAL, 0, 0xff);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
        return;
    }
    gl.stencilMask(0xff);
    gl.colorMask(false, false, false, false);
    gl.stencilFunc(gl.ALWAYS, 0, 0xff);
    if (stencil === STENCIL_COUNT) {
        gl.stencilOp(gl.KEEP, gl.INVERT, gl.INVERT);
    } else {
        gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.INCR_WRAP, gl.INCR_WRAP);
        gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.DECR_WRAP, gl.DECR_WRAP);
    }
}

/**
 * Clear the stencil of the bound target to 0. A slab cap clears it before
 * each count, per renderer, so no bit of an earlier cap (left where its paint
 * failed the depth test) is carried over. Not part of the draw state: a state
 * that is set twice must not clear twice, and one that does not change must
 * still be able to clear.
 */
export function clearStencil(gl: GL): void {
    gl.stencilMask(0xff);
    gl.clearStencil(0);
    gl.clear(gl.STENCIL_BUFFER_BIT);
}

/** The draw state a GL context is in, and the calls that change it. */
export class RenderStateTracker {
    private _bits = INITIAL_RENDER_STATE;

    /** Put the context in the initial state, whatever it was in. */
    reset(gl: GL): void {
        const s = unpackRenderState(INITIAL_RENDER_STATE);
        setCap(gl, gl.BLEND, s.blend);
        applyBlendMode(gl, s.blendMode);
        setCap(gl, gl.DEPTH_TEST, s.depthTest);
        gl.depthMask(s.depthWrite);
        setCap(gl, gl.CULL_FACE, s.cull);
        gl.frontFace(s.frontCCW ? gl.CCW : gl.CW);
        applyStencil(gl, s.stencil);
        this._bits = INITIAL_RENDER_STATE;
    }

    /** Make `bits` the current state: one group of GL calls per field that differs. */
    set(gl: GL, bits: number): void {
        if (bits === this._bits) return;
        const prev = unpackRenderState(this._bits);
        const next = unpackRenderState(bits);
        if (next.blend !== prev.blend) setCap(gl, gl.BLEND, next.blend);
        if (next.blendMode !== prev.blendMode) applyBlendMode(gl, next.blendMode);
        if (next.depthTest !== prev.depthTest) setCap(gl, gl.DEPTH_TEST, next.depthTest);
        if (next.depthWrite !== prev.depthWrite) gl.depthMask(next.depthWrite);
        if (next.cull !== prev.cull) setCap(gl, gl.CULL_FACE, next.cull);
        if (next.frontCCW !== prev.frontCCW) gl.frontFace(next.frontCCW ? gl.CCW : gl.CW);
        if (next.stencil !== prev.stencil) applyStencil(gl, next.stencil);
        this._bits = bits;
    }
}

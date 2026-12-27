import { describe, it, expect, vi } from 'vitest'
import { GfxManager } from '@renderer/worker/server/gfx_manager'
import { INITIAL_RENDER_STATE } from '@renderer/worker/server/gfx/glState'

/**
 * The WebGL side of gfx::RenderState (src/gfx/RenderState.hpp).
 *
 * libcuemol2 hands the whole draw state over as one number
 * (RenderState::pack(); the C++ side of the layout is pinned by
 * src/tests/gfx/test_drawstate.cpp). These tests pin how the bits are read,
 * the GL calls of each field, and that only what differs reaches GL.
 */

// bit 0 blend, bits 1-2 blendMode, bit 3 depthTest, bit 4 depthWrite,
// bit 5 cull, bit 6 frontCCW, bits 7-8 stencil
const BLEND = 1
const MODE = (m: number) => m << 1
const DEPTH_TEST = 1 << 3
const DEPTH_WRITE = 1 << 4
const CULL = 1 << 5
const CCW = 1 << 6
const STENCIL = (s: number) => s << 7

// Distinct sentinel values so a wrong constant is caught.
const GL = {
    CULL_FACE: 0xb44,
    BLEND: 0xbe2,
    DEPTH_TEST: 0xb71,
    STENCIL_TEST: 0xb90,
    STENCIL_BUFFER_BIT: 0x400,
    CCW: 0x901,
    CW: 0x900,
    ZERO: 0,
    ONE: 1,
    SRC_ALPHA: 0x302,
    ONE_MINUS_SRC_ALPHA: 0x303,
    ONE_MINUS_DST_COLOR: 0x307,
    ALWAYS: 0x207,
    NOTEQUAL: 0x205,
    KEEP: 0x1e00,
    INVERT: 0x150a,
    FRONT: 0x404,
    BACK: 0x405,
    INCR_WRAP: 0x8507,
    DECR_WRAP: 0x8508,
}

/** A GL double that logs every call as `name(args)`. */
function makeGl() {
    const calls: string[] = []
    const gl: Record<string, unknown> = { ...GL }
    for (const name of [
        'enable', 'disable', 'frontFace', 'blendFunc', 'blendFuncSeparate', 'depthMask', 'colorMask',
        'stencilMask', 'stencilFunc', 'stencilOp', 'stencilOpSeparate', 'clearStencil', 'clear',
    ]) {
        gl[name] = vi.fn((...args: unknown[]) => { calls.push(`${name}(${args.join(',')})`) })
    }
    return { gl, calls }
}

function makeGfx(gl: unknown): GfxManager {
    const gfx = new GfxManager({ getService: vi.fn(() => ({})) })
    ;(gfx as unknown as { _context: unknown })._context = gl
    return gfx
}

/** The calls one setRenderState() makes, starting from the initial state. */
function callsFor(bits: number): string[] {
    const { gl, calls } = makeGl()
    makeGfx(gl).setRenderState(bits)
    return calls
}

describe('GfxManager.setRenderState', () => {
    it('starts in RenderState() and issues calls only for the fields that differ', () => {
        const { gl, calls } = makeGl()
        const gfx = makeGfx(gl)
        expect(INITIAL_RENDER_STATE).toBe(BLEND | DEPTH_TEST | DEPTH_WRITE | CCW)

        gfx.setRenderState(INITIAL_RENDER_STATE)
        expect(calls).toEqual([])

        // a full-screen pass: no depth test, no blending
        gfx.setRenderState(DEPTH_WRITE | CCW)
        expect(calls).toEqual([`disable(${GL.BLEND})`, `disable(${GL.DEPTH_TEST})`])

        // the same state again costs nothing
        calls.length = 0
        gfx.setRenderState(DEPTH_WRITE | CCW)
        expect(calls).toEqual([])
    })

    it('maps each field to its GL state', () => {
        const base = INITIAL_RENDER_STATE
        expect(callsFor(base & ~DEPTH_WRITE)).toEqual(['depthMask(false)'])
        expect(callsFor(base | CULL)).toEqual([`enable(${GL.CULL_FACE})`])
        expect(callsFor(base & ~CCW)).toEqual([`frontFace(${GL.CW})`])
        expect(callsFor(base | MODE(1))).toEqual([`blendFunc(${GL.ONE},${GL.ONE})`])
        expect(callsFor(base | MODE(2))).toEqual([
            `blendFuncSeparate(${GL.SRC_ALPHA},${GL.ONE_MINUS_SRC_ALPHA},${GL.ONE},${GL.ONE_MINUS_SRC_ALPHA})`,
        ])
        // the centre mark: the colour inverts the destination, the alpha stays the source's
        expect(callsFor(base | MODE(3))).toEqual([
            `blendFuncSeparate(${GL.ONE_MINUS_DST_COLOR},${GL.ZERO},${GL.ONE},${GL.ZERO})`,
        ])
    })

    it('draws the stencil stages of a slab cap, and clears the stencil only when asked', () => {
        const { gl, calls } = makeGl()
        const gfx = makeGfx(gl)
        const base = INITIAL_RENDER_STATE

        // count: the stencil only, one bit inverted per fragment
        gfx.setRenderState(base | STENCIL(1))
        expect(calls).toEqual([
            `enable(${GL.STENCIL_TEST})`, 'stencilMask(255)', 'colorMask(false,false,false,false)',
            `stencilFunc(${GL.ALWAYS},0,255)`, `stencilOp(${GL.KEEP},${GL.INVERT},${GL.INVERT})`,
        ])
        expect(calls.some((c) => c.startsWith('clear'))).toBe(false)

        // paint: colour again, only where the count is not 0
        calls.length = 0
        gfx.setRenderState(base | STENCIL(2))
        expect(calls).toEqual([
            `enable(${GL.STENCIL_TEST})`, 'colorMask(true,true,true,true)',
            `stencilFunc(${GL.NOTEQUAL},0,255)`, `stencilOp(${GL.KEEP},${GL.KEEP},${GL.KEEP})`,
        ])

        // count the winding: front faces add, back faces subtract
        calls.length = 0
        gfx.setRenderState(base | STENCIL(3))
        expect(calls.slice(-2)).toEqual([
            `stencilOpSeparate(${GL.FRONT},${GL.KEEP},${GL.INCR_WRAP},${GL.INCR_WRAP})`,
            `stencilOpSeparate(${GL.BACK},${GL.KEEP},${GL.DECR_WRAP},${GL.DECR_WRAP})`,
        ])

        calls.length = 0
        gfx.setRenderState(base)
        expect(calls).toEqual([`disable(${GL.STENCIL_TEST})`, 'colorMask(true,true,true,true)'])

        // The clear is a command of its own: it runs every time it is asked
        // for, whatever the state is.
        calls.length = 0
        gfx.clearStencil()
        gfx.clearStencil()
        expect(calls.filter((c) => c === `clear(${GL.STENCIL_BUFFER_BIT})`)).toHaveLength(2)
    })
})

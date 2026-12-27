import { describe, it, expect, vi } from 'vitest'
import { ShaderStore } from '@renderer/worker/server/gfx/ShaderStore'

/**
 * Every primitive of a program asks for the program's draw parameter buffer
 * when it is set up, so the store is asked many times for the same one.
 */
describe('ShaderStore.initDrawParamsUBO', () => {
    it('keeps one buffer a program, and replaces it only for another size', () => {
        let made = 0
        const gl = {
            UNIFORM_BUFFER: 0x8a11,
            DYNAMIC_DRAW: 0x88e8,
            createBuffer: vi.fn(() => ({ id: ++made })),
            deleteBuffer: vi.fn(),
            bindBuffer: vi.fn(),
            bindBufferBase: vi.fn(),
            bufferData: vi.fn(),
        }
        const store = new ShaderStore()
        store.setContext(gl as unknown as WebGL2RenderingContext)

        store.initDrawParamsUBO('gpu_trig', 64)
        store.initDrawParamsUBO('gpu_trig', 64)
        store.initDrawParamsUBO('gpu_sphere2', 64)
        expect(gl.createBuffer).toHaveBeenCalledTimes(2)
        expect(gl.deleteBuffer).not.toHaveBeenCalled()

        store.initDrawParamsUBO('gpu_trig', 96)
        expect(gl.deleteBuffer).toHaveBeenCalledWith({ id: 1 })
        expect(gl.createBuffer).toHaveBeenCalledTimes(3)
    })
})

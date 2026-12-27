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

/**
 * The addon sends a program's draw parameters only when they changed, so a
 * draw may come without an update: the buffer must already be the bound one.
 */
describe('ShaderStore.enableShader', () => {
    it("binds the program's own draw parameter buffer", () => {
        let made = 0
        const gl = {
            UNIFORM_BUFFER: 0x8a11,
            DYNAMIC_DRAW: 0x88e8,
            createBuffer: vi.fn(() => ({ id: ++made })),
            bindBuffer: vi.fn(),
            bindBufferBase: vi.fn(),
            bufferData: vi.fn(),
            bufferSubData: vi.fn(),
            useProgram: vi.fn(),
        }
        const store = new ShaderStore()
        store.setContext(gl as unknown as WebGL2RenderingContext)
        ;(store as unknown as { _prog_data: Record<string, object> })._prog_data = { a: {}, b: {} }
        store.initDrawParamsUBO('a', 16)
        store.initDrawParamsUBO('b', 16)
        gl.bindBufferBase.mockClear()

        store.enableShader('a')
        expect(gl.bindBufferBase).toHaveBeenLastCalledWith(gl.UNIFORM_BUFFER, 2, { id: 1 })
        // An update writes the buffer and leaves the binding alone.
        store.updateDrawParamsUBO('b', new ArrayBuffer(16))
        expect(gl.bindBufferBase).toHaveBeenCalledTimes(1)
    })
})

/**
 * The addon deletes a program when the last scene that used it is closed.
 * The next scene asks for the same name.
 */
describe('ShaderStore.deleteShader', () => {
    it('forgets the program and its draw parameter buffer, so the name compiles again', () => {
        const gl = {
            UNIFORM_BUFFER: 0x8a11,
            DYNAMIC_DRAW: 0x88e8,
            VERTEX_SHADER: 0x8b31,
            FRAGMENT_SHADER: 0x8b30,
            COMPILE_STATUS: 0x8b81,
            LINK_STATUS: 0x8b82,
            INVALID_INDEX: 0xffffffff,
            createProgram: vi.fn(() => ({})),
            deleteProgram: vi.fn(),
            createShader: vi.fn(() => ({})),
            shaderSource: vi.fn(),
            compileShader: vi.fn(),
            getShaderParameter: vi.fn(() => true),
            attachShader: vi.fn(),
            linkProgram: vi.fn(),
            getProgramParameter: vi.fn(() => true),
            getUniformBlockIndex: vi.fn(() => 0xffffffff),
            createBuffer: vi.fn(() => ({})),
            deleteBuffer: vi.fn(),
            bindBuffer: vi.fn(),
            bindBufferBase: vi.fn(),
            bufferData: vi.fn(),
        }
        const store = new ShaderStore()
        store.setContext(gl as unknown as WebGL2RenderingContext)
        const sources = { vertex: 'void main(){}', fragment: 'void main(){}' }

        expect(store.createShader('gpu_trig', sources)).toBe(true)
        store.initDrawParamsUBO('gpu_trig', 16)
        expect(store.createShader('gpu_trig', sources)).toBe(true)
        expect(gl.createProgram).toHaveBeenCalledTimes(1)

        expect(store.deleteShader('gpu_trig')).toBe(true)
        expect(gl.deleteProgram).toHaveBeenCalledTimes(1)
        expect(gl.deleteBuffer).toHaveBeenCalledTimes(1)
        expect(store.getProgram('gpu_trig')).toBeUndefined()

        expect(store.createShader('gpu_trig', sources)).toBe(true)
        expect(gl.createProgram).toHaveBeenCalledTimes(2)
    })
})

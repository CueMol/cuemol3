/**
 * @file worker/shared/result.test.ts
 * @description Pins the wire shape of a service result.
 */

import { describe, it, expect } from 'vitest'
import { ok, fail, failFrom } from './result'

describe('ok', () => {
    it('is a bare success with no data', () => {
        expect(ok()).toEqual({ ok: true })
    })

    it('spreads data beside the flag', () => {
        expect(ok({ objId: 7 })).toEqual({ ok: true, objId: 7 })
    })

    it('does not let data override the flag', () => {
        // Structurally impossible through the types, but the runtime spread
        // order is what makes it so.
        expect(ok({ ok: false } as unknown as { objId: number })).toEqual({ ok: true })
    })
})

describe('fail', () => {
    it('carries a code when given one', () => {
        expect(fail('gone', 'not-found')).toEqual({ ok: false, error: 'gone', code: 'not-found' })
    })

    it('carries the reason alone, omitting the code key entirely, when no code is given', () => {
        expect(fail('no such scene')).toEqual({ ok: false, error: 'no such scene' })
        expect('code' in fail('x')).toBe(false)
    })
})

describe('failFrom', () => {
    it('uses the Error message, not the "Error: " prefixed String()', () => {
        expect(failFrom(new Error('boom'))).toEqual({ ok: false, error: 'boom', code: 'native' })
    })

    it('stringifies a non-Error throw', () => {
        expect(failFrom('raw')).toEqual({ ok: false, error: 'raw', code: 'native' })
        expect(failFrom({ toString: () => 'obj' })).toEqual({ ok: false, error: 'obj', code: 'native' })
    })

    it('takes an explicit code', () => {
        expect(failFrom(new Error('404'), 'io').code).toBe('io')
    })
})

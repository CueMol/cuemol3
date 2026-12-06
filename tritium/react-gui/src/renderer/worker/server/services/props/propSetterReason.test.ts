/**
 * A C++ property setter that refuses a value throws with a reason; the
 * binding (libcuemol2_api/binding.cpp setProp) wraps it as
 * "Exception occured in setProp for <name>: <message> @ <function> in
 * <file>:<line>". Only the message may reach the user (the console shows it
 * in place of the generic "could not be written"), so the wrapping is pinned
 * here: if the binding's format changes, the reason would be lost silently.
 */
import { describe, expect, it } from 'vitest'
import { propSetterReason } from './write'

describe('propSetterReason', () => {
    it('keeps only the setter message of the binding error', () => {
        const e = new Error(
            'Exception occured in setProp for clip_cap_grid: clip_cap_grid must be at least 0.1 (angstrom); 0.05 given @  in /src/modules/surface/DirectSurfRenderer.cpp:950',
        )
        expect(propSetterReason(e)).toBe('clip_cap_grid must be at least 0.1 (angstrom); 0.05 given')
    })

    it('gives null for errors without a setter message', () => {
        expect(propSetterReason(new Error('Unknown Exception occured in setProp for x'))).toBeNull()
        expect(propSetterReason(undefined)).toBeNull()
    })
})

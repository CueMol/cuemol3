/**
 * Pin contract for fopen-opt-dlgs/rendTypeHistory.ts.
 *
 * Mirrors UXP `pref.get/set("cuemol2.ui.histories.new_renderer_type" + obj_type)`
 * semantics on top of localStorage: per-objType last-used renderer type,
 * resilient to a stored payload of the wrong shape, and a no-op on empty
 * keys/values. (The corrupt-JSON fallback belongs to utils/localStorageJSON.)
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
    STORAGE_KEY,
    getDefaultRendType,
    setDefaultRendType,
} from '@renderer/dialogs/fopen-opt-dlgs/rendTypeHistory'

describe('rendTypeHistory', () => {
    beforeEach(() => {
        globalThis.localStorage.clear()
    })

    it('keeps entries for different objTypes independent', () => {
        setDefaultRendType('MolCoord', 'ribbon')
        setDefaultRendType('DensityMap', 'contour')
        expect(getDefaultRendType('MolCoord')).toBe('ribbon')
        expect(getDefaultRendType('DensityMap')).toBe('contour')
        // A second set for one objType replaces only that entry.
        setDefaultRendType('MolCoord', 'cartoon')
        expect(getDefaultRendType('MolCoord')).toBe('cartoon')
        expect(getDefaultRendType('DensityMap')).toBe('contour')
    })

    it('returns undefined when stored payload is not a plain object', () => {
        globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(['ribbon']))
        expect(getDefaultRendType('MolCoord')).toBeUndefined()
    })

    it('returns undefined for an objType key whose stored value is not a string', () => {
        globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify({ MolCoord: 123 }))
        expect(getDefaultRendType('MolCoord')).toBeUndefined()
    })

    it('set is a no-op when objType is empty', () => {
        setDefaultRendType('', 'ribbon')
        expect(globalThis.localStorage.getItem(STORAGE_KEY)).toBeNull()
    })

    it('set is a no-op when rendType is empty', () => {
        setDefaultRendType('MolCoord', '')
        expect(globalThis.localStorage.getItem(STORAGE_KEY)).toBeNull()
    })
})

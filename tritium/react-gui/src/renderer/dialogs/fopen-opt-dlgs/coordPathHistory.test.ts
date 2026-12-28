/**
 * Tests for the AMBER prmtop option dialog's coordinate path history:
 * localStorage-backed last-used path round-trip.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
    getLastCoordPath,
    setLastCoordPath,
    STORAGE_KEY as COORD_STORAGE_KEY,
} from '@renderer/dialogs/fopen-opt-dlgs/coordPathHistory'

describe('coordPathHistory (AMBER)', () => {
    beforeEach(() => {
        localStorage.removeItem(COORD_STORAGE_KEY)
    })

    it('round-trips the last path and ignores an empty set', () => {
        expect(getLastCoordPath()).toBeUndefined()
        setLastCoordPath('/data/system.rst7')
        expect(getLastCoordPath()).toBe('/data/system.rst7')
        setLastCoordPath('')
        expect(getLastCoordPath()).toBe('/data/system.rst7')
    })
})

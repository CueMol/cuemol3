/**
 * The Density map pane's Level field: which property it writes and in which
 * unit, per map kind and the unit chosen.
 */
import { describe, it, expect } from 'vitest'
import { A3_PER_KDA, formatLevel, levelControlFor, levelUnitOf, levelUnitsFor, SIGMA } from '@renderer/features/density/levelControl'
import type { MapRendererState } from '@renderer/worker/server/services/map/types'

function state(over: Partial<MapRendererState>): MapRendererState {
    return {
        alpha: 1, color: '', colormode: 'solid', extent: 10,
        siglevel: 1.5, useAbsLevel: false, level: 0.3, levelUnit: 'sigma',
        maxLevel: 5, minLevel: -5, maxExtent: 100, denSigma: 0.2,
        // unreadable (an older addon): the field falls back to the raw range
        uiLevelRange: [NaN, NaN], uiAbsLevelRange: [NaN, NaN],
        regionResolved: 'box', mapType: 'xtal', enclosedVolume: null, dust: null, filter: null,
        defaults: { alpha: false, siglevel: false, extent: false, dust_size: false },
        ...over,
    }
}

describe('levelControlFor', () => {
    it('offers the units of the map kind, and writes each through its own property', () => {
        const xtal = state({})
        expect(levelUnitsFor(xtal)).toEqual(['sigma', 'abs'])
        expect(levelUnitOf(xtal, 'mass')).toBe('sigma') // a crystal has no mass unit
        const sigma = levelControlFor(xtal, 'sigma')
        expect(sigma).toMatchObject({ value: 1.5, min: -5, max: 5 })
        expect(sigma.write(2)).toEqual({ kind: 'prop', prop: 'siglevel', value: 2 })

        const em = state({ levelUnit: 'percent', siglevel: 1.0, useAbsLevel: true, enclosedVolume: 2.42e5 })
        expect(levelUnitsFor(em)).toEqual(['percent', 'abs', 'sigma', 'mass'])
        expect(levelUnitOf(em)).toBe('abs')
        // sigma on a cryo-EM map: the level over the standard deviation, written as `level`
        expect(levelUnitOf(em, 'sigma')).toBe('sigma')
        const emSigma = levelControlFor(em, 'sigma')
        expect(emSigma.value).toBeCloseTo(1.5)
        expect(emSigma.write(2)).toEqual({ kind: 'prop', prop: 'level', value: 0.4 })
        expect(levelUnitOf(em, 'mass')).toBe('mass')
        // top percent, capped at 10 so the field stays usable
        expect(levelControlFor(em, 'percent')).toMatchObject({ value: 1.0, min: 0, max: 10 })
        // absolute: the density range, written back as `level`
        const abs = levelControlFor(em, 'abs')
        expect(abs).toMatchObject({ value: 0.3, min: -1, max: 1 })
        expect(abs.write(0.4)).toEqual({ kind: 'prop', prop: 'level', value: 0.4 })
        // mass: the enclosed volume at 1.21 A^3 per dalton, written as a volume
        const mass = levelControlFor(em, 'mass')
        expect(mass).toMatchObject({ value: 200, step: 10 })
        expect(mass.write(100)).toEqual({ kind: 'volume', volume: 100 * A3_PER_KDA })
    })

    it('labels a histogram end in the unit shown, empty until the map has converted it', () => {
        const em = state({ levelUnit: 'percent' })
        expect(formatLevel(0.3, 'abs', em, null)).toBe('0.3')
        expect(formatLevel(0.3, 'sigma', state({}), null)).toBe(`1.5 ${SIGMA}`)
        expect(formatLevel(0.3, 'mass', em, null)).toBe('')
        const converted = { percent: new Map([[0.3, 1.234]]), volume: new Map([[0.3, 2.42e5]]) }
        expect(formatLevel(0.3, 'percent', em, converted)).toBe('1.23 %')
        expect(formatLevel(0.3, 'mass', em, converted)).toBe('200 kDa')
    })

    it("offers the renderer's UI range, not the raw extremes, in every mode", () => {
        // A masked cryo-EM map: everything above 0.66 % is background, and the
        // maximum is an outlier far above the top 0.01 %.
        const ui = { uiLevelRange: [0.01, 0.66] as [number, number], uiAbsLevelRange: [0.027, 0.97] as [number, number] }
        expect(levelControlFor(state({ ...ui, levelUnit: 'percent', siglevel: 0.66 }), 'percent')).toMatchObject({ min: 0.01, max: 0.66 })
        expect(levelControlFor(state({ ...ui, levelUnit: 'percent' }), 'abs')).toMatchObject({ min: 0.027, max: 0.97 })
        expect(levelControlFor(state({ ...ui, uiLevelRange: [-4, 12] }), 'sigma')).toMatchObject({ min: -4, max: 12 })
    })
})

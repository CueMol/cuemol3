/**
 * @file features/density/levelControl.ts
 * @description How the Density map pane's Level field maps onto the map
 * renderer: the units a level can be shown and typed in, and for each the
 * value, range and step of the field and what a typed value writes.
 *
 * The units are per map kind. A crystallographic map: sigma (`siglevel`) or
 * absolute density (`level`). A cryo-EM map: the top percent of grid points
 * (`siglevel`), absolute density, sigma, or the mass of protein whose volume
 * the contour encloses. C++ converts a `level` write back through the map
 * kind (marking `siglevel` modified), and finds the level for a volume. Sigma
 * on a cryo-EM map is the absolute level over the map's standard deviation.
 *
 * The histogram under the field is always in absolute density; `formatLevel`
 * labels its ends in the chosen unit. Pure, so the mapping is testable
 * without mounting the pane.
 */
import type { MapRendererPropName, MapRendererState } from '@renderer/worker/server/services/map/types'

export const SIGMA = String.fromCharCode(0x03c3)

/** A unit the level is shown and typed in. */
export type LevelUnit = 'sigma' | 'abs' | 'percent' | 'mass'

/** Short labels for the unit menu and the histogram's ends. */
export const LEVEL_UNIT_LABELS: Readonly<Record<LevelUnit, string>> = {
    sigma: SIGMA,
    abs: 'abs',
    percent: '%',
    mass: 'kDa',
}

/** What each unit is, for the menu's tooltip. */
export const LEVEL_UNIT_TITLES: Readonly<Record<LevelUnit, string>> = {
    sigma: 'Multiples of the standard deviation of the map',
    abs: 'The density values of the map file',
    percent: 'Top percent of the grid points inside the contour',
    mass: 'Mass of protein whose volume the contour encloses (1.21 cubic angstroms per dalton)',
}

/** Volume of protein per kilodalton (A^3), from 1.21 A^3 per dalton. */
export const A3_PER_KDA = 1210

/** What a value typed into the field writes. */
export type LevelWrite =
    | { kind: 'prop'; prop: Extract<MapRendererPropName, 'siglevel' | 'level'>; value: number }
    | { kind: 'volume'; volume: number }

export interface LevelControl {
    unit: LevelUnit
    value: number
    min: number
    max: number
    step: number
    /** Grid the shown value is rounded to. */
    precision: number
    /** The write for a value typed in this unit. */
    write: (value: number) => LevelWrite
}

/** The units a map's level can be shown in; the first is the map kind's native one. */
export function levelUnitsFor(state: MapRendererState | null): LevelUnit[] {
    if (state?.levelUnit !== 'percent') return ['sigma', 'abs']
    return state.enclosedVolume === null ? ['percent', 'abs', 'sigma'] : ['percent', 'abs', 'sigma', 'mass']
}

/**
 * Whether `unit` is a choice of the pane alone: the renderer has no setting
 * that says it, so nothing is written and the scene does not keep it.
 */
export function isPaneOnlyUnit(state: MapRendererState | null, unit: LevelUnit): boolean {
    return unit === 'mass' || (unit === 'sigma' && state?.levelUnit === 'percent')
}

/**
 * The unit shown: `use_abslevel` picks between the native unit and absolute
 * (it is saved with the scene); `chosen`, a pane-only unit picked for this
 * renderer, goes on top of it.
 */
export function levelUnitOf(state: MapRendererState | null, chosen?: LevelUnit): LevelUnit {
    const units = levelUnitsFor(state)
    if (chosen !== undefined && isPaneOnlyUnit(state, chosen) && units.includes(chosen)) return chosen
    return state?.useAbsLevel ? 'abs' : units[0]
}

/**
 * Absolute-mode step from the displayed range. Mirrors UXP `updateWidget`
 * (lines 241-248): `10^floor(log10(rng/100))`, with a floor for `rng <= 0`.
 */
export function absoluteStep(rangeAbs: number): number {
    if (!Number.isFinite(rangeAbs) || rangeAbs <= 0) return 0.01
    return Math.pow(10, Math.floor(Math.log10(rangeAbs / 100)))
}

/** `range` when both ends are finite and ordered, else `fallback`. */
function rangeOr(range: [number, number], fallback: [number, number]): [number, number] {
    const [lo, hi] = range
    return Number.isFinite(lo) && Number.isFinite(hi) && hi > lo ? [lo, hi] : fallback
}

/**
 * Field parameters for the Level row in `unit`.
 *
 * The sigma, percent and absolute ranges are the ones the renderer offers for
 * a UI (`uiLevelRange` / `uiAbsLevelRange`): background to the top 0.01% of
 * grid points, so neither the masked background of a cryo-EM map nor an
 * outlier maximum takes up the range. The inspector still reaches the whole
 * range. A mass has no upper bound of its own; its step is a tenth of its
 * magnitude.
 */
export function levelControlFor(state: MapRendererState | null, unit: LevelUnit): LevelControl {
    const prop = (name: 'siglevel' | 'level') => (value: number): LevelWrite => ({ kind: 'prop', prop: name, value })
    if (!state) {
        return { unit, value: 0, min: -10, max: 10, step: 0.1, precision: 0.01, write: prop('siglevel') }
    }
    if (unit === 'mass') {
        const value = (state.enclosedVolume ?? 0) / A3_PER_KDA
        const step = Math.max(1, Math.pow(10, Math.floor(Math.log10(Math.max(value, 1))) - 1))
        return {
            unit, value, min: 1, max: Number.MAX_SAFE_INTEGER, step, precision: 1,
            write: (kda) => ({ kind: 'volume', volume: kda * A3_PER_KDA }),
        }
    }
    if (unit === 'abs') {
        const [min, max] = rangeOr(state.uiAbsLevelRange, [state.minLevel * state.denSigma, state.maxLevel * state.denSigma])
        const step = absoluteStep(max - min)
        return { unit, value: state.level, min, max, step, precision: step / 10, write: prop('level') }
    }
    if (unit === 'sigma' && state.levelUnit === 'percent') {
        // No sigma setting on a cryo-EM map: the absolute level over the
        // map's standard deviation, as the histogram's ends are labelled.
        const sd = state.denSigma
        const [min, max] = rangeOr(state.uiAbsLevelRange, [state.minLevel * sd, state.maxLevel * sd])
        return {
            unit, value: state.level / sd, min: min / sd, max: max / sd, step: 0.1, precision: 0.01,
            write: (v) => ({ kind: 'prop', prop: 'level', value: v * sd }),
        }
    }
    if (unit === 'percent') {
        const [min, max] = rangeOr(state.uiLevelRange, [0, 10])
        return { unit, value: state.siglevel, min, max, step: 0.01, precision: 0.001, write: prop('siglevel') }
    }
    const [min, max] = rangeOr(state.uiLevelRange, [state.minLevel, state.maxLevel])
    return { unit, value: state.siglevel, min, max, step: 0.1, precision: 0.01, write: prop('siglevel') }
}

/** The histogram ends (absolute levels) in the units the map has to be asked for. */
export interface ConvertedLevels {
    /** Absolute level -> top percent of grid points. */
    percent: ReadonlyMap<number, number>
    /** Absolute level -> enclosed volume (A^3). */
    volume: ReadonlyMap<number, number>
}

/** A number in three significant digits, or '' when it is not known. */
function short(v: number | undefined): string {
    return v !== undefined && Number.isFinite(v) ? Number(v.toPrecision(3)).toString() : ''
}

/**
 * An absolute level as text in `unit`, with the unit's label. Sigma is a
 * ratio; percent and mass come from the map's distribution (`converted`) and
 * are empty until it has answered.
 */
export function formatLevel(level: number, unit: LevelUnit, state: MapRendererState | null, converted: ConvertedLevels | null): string {
    if (unit === 'abs') return short(level)
    let text: string
    if (unit === 'sigma') text = short(state && state.denSigma > 0 ? level / state.denSigma : undefined)
    else if (unit === 'percent') text = short(converted?.percent.get(level))
    else {
        const vol = converted?.volume.get(level)
        text = short(vol === undefined ? undefined : vol / A3_PER_KDA)
    }
    return text === '' ? '' : `${text} ${LEVEL_UNIT_LABELS[unit]}`
}

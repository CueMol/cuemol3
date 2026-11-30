/**
 * @file plugins/pymol-console/worker/commands/colorCommands.ts
 * @description `set_color` and `spectrum`.
 *
 * `set_color` defines a named colour in a scene-local style set called `pym`,
 * made the first time it is needed. `ColCompiler` resolves a bare name it
 * does not know as a named colour, so `color <name>, sel` finds it without
 * anything else changing.
 *
 * `spectrum` colours the selected atoms by B-factor, occupancy, atom order or
 * residue order, over a palette (`set_atom_colors_by`): the atoms' own
 * colours, which every representation shows (repCommands.ts `showMolColour`).
 */

import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { CmdContext, CmdOutcome, PymCommand } from './types'
import { isDefaulted, moleculeSelections, runOp, toNumber } from './helpers'
import type { MoleculeSelection } from './helpers'
import { PYMOL_COLORS, toCueMolColor } from './pymolColors'
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver'

/** The scene-local style set `set_color` writes into. */
const PYM_STYLE_SET = 'pym'

/** Two-digit hex of a 0..1 channel. */
function hex2(v: number): string {
  return Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')
}

/**
 * The colour a `set_color` value names, as `#rrggbb`.
 *
 * PyMOL takes `[r, g, b]`, and reads the three as 0..255 when any of them is
 * above 1 (viewing.py set_color). `#rrggbb` and `0xrrggbb` are accepted too.
 *
 * @returns null when the value is none of those.
 */
export function parseRgb(raw: string): string | null {
  const text = raw.trim()
  const hex = /^(?:#|0x)([0-9a-f]{6})$/i.exec(text)
  if (hex) return `#${hex[1].toLowerCase()}`
  const list = /^\[?\s*([^,\]]+),([^,\]]+),([^,\]]+)\]?$/.exec(text)
  if (!list) return null
  const rgb = [list[1], list[2], list[3]].map((v) => toNumber(v.trim()))
  if (rgb.some((v) => v === null || v < 0)) return null
  const values = rgb as number[]
  const scale = values.some((v) => v > 1) ? 255 : 1
  return `#${values.map((v) => hex2(v / scale)).join('')}`
}

const setColor: PymCommand = {
  name: 'set_color',
  params: [{ name: 'name' }, { name: 'rgb' }, { name: 'mode', default: '0' }],
  // PyMOL's keyword table has set_color as LEGACY: `set_color dblue= [0, 0, 1]`
  // is the name and the colour, not a named argument.
  mode: 'legacy',
  mutates: true,
  summary: 'Define a named colour, e.g. set_color mycol, [1.0, 0.5, 0.0].',
  async run(ctx, args, cc) {
    const name = args.name.trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      return { ok: false, error: `Error: "${name}" is not a usable colour name (letters, digits and _ only)` }
    }
    const colour = parseRgb(args.rgb)
    if (colour === null) {
      return { ok: false, error: 'Error: give the colour as [r, g, b] (0-1 or 0-255) or #rrggbb' }
    }
    if (!isDefaulted(args.mode, '0')) cc.warn('set_color: mode is ignored')
    // The console reads PyMOL's own names from its table first, so a
    // redefinition would be stored but never used.
    if (PYMOL_COLORS[name.toLowerCase()] !== undefined) {
      cc.warn(`"${name}" is a built-in PyMOL colour; color keeps using the built-in value`)
    }

    // define_color makes the scene's `pym` set when it has none.
    const res = await runOp(ctx, cc, 'define_color', { name, color: colour, styleSet: PYM_STYLE_SET })
    if (!res.ok) return { ok: false, error: `Error: cannot define colour "${name}"` }
    cc.print(` Color: "${name}" defined as ${colour}.`)
    return { ok: true }
  },
}

/**
 * How a `spectrum` request is carried out: the colours, low to high, spread
 * over the value (`set_atom_colors_by`). `count` is the atom order, `resi`
 * the residue order (each from the start of the selection, or of each chain
 * with `perChain`).
 */
export interface SpectrumPlan {
  by: 'b' | 'q' | 'count' | 'resi'
  colors: string[]
  perChain?: boolean
}

/** PyMOL's named multi-colour palettes (`viewing.py` `palette_colors_dict`). */
const PALETTE_COLORS: Readonly<Record<string, string>> = {
  rainbow_cycle: 'magenta blue cyan green yellow orange red magenta',
  rainbow_cycle_rev: 'magenta red orange yellow green cyan blue magenta',
  rainbow: 'blue cyan green yellow orange red',
  rainbow_rev: 'red orange yellow green cyan blue',
  rainbow2: 'blue cyan green yellow orange red',
  rainbow2_rev: 'red orange yellow green cyan blue',
  gcbmry: 'green cyan blue magenta red yellow',
  yrmbcg: 'yellow red magenta blue cyan green',
  cbmr: 'cyan blue magenta red',
  rmbc: 'red magenta blue cyan',
}

/**
 * What `spectrum <expression>, <palette>` becomes here, or why it cannot.
 *
 * The palette is a name (`blue_red`, `rainbow`) or the colours themselves,
 * space separated (`blue red`), as PyMOL's spectrum takes either; the colours
 * are spread evenly over the value and interpolated in RGB in between, as
 * PyMOL's `spectrumany` does. Partial charges are refused (CueMol keeps none).
 */
export function planSpectrum(expression: string, palette: string): SpectrumPlan | { error: string } {
  const expr = expression.trim().toLowerCase()
  const pal = palette.trim().toLowerCase()
  if (expr === 'pc') return { error: 'Error: spectrum pc: CueMol keeps no partial charges' }
  if (expr !== 'b' && expr !== 'q' && expr !== 'count' && expr !== 'resi') {
    return { error: `Error: unknown spectrum expression "${expression}" (one of b, q, count, resi)` }
  }
  const named = pal.includes(' ') ? pal : (PALETTE_COLORS[pal] ?? pal.replace(/_/g, ' '))
  const parts = named.split(/\s+/).filter((p) => p !== '')
  const colors = parts.map((p) => (PYMOL_COLORS[p] === undefined ? null : toCueMolColor(p)))
  if (parts.length < 2 || colors.some((c) => c === null)) {
    return {
      error:
        `Error: spectrum ${expr}: palette "${palette}" cannot be drawn here; ` +
        'give two colours or more PyMOL names, or a palette such as blue_red or rainbow',
    }
  }
  return { by: expr, colors: colors as string[] }
}

/**
 * The range of the B-factors (or occupancies) of `objIds`' atoms together,
 * as PyMOL takes the selection's own range when no minimum / maximum is
 * given; null when no atom has a value.
 */
function valueRange(ctx: WorkerContext, sceneId: number, objIds: number[], mode: 'bfac' | 'occ'): { min: number; max: number } | null {
  const scene = getSceneOrNull(ctx, sceneId)
  let min = Infinity
  let max = -Infinity
  for (const id of objIds) {
    try {
      const mol = scene?.getObject(id) as unknown as { getPropArray?: (p: string) => unknown } | null
      const ba = mol?.getPropArray?.(mode)
      if (!ba) continue
      const bytes = ctx.svc.copyToTypedArray(ba) as Uint8Array
      for (const v of new Float32Array(bytes.slice().buffer)) {
        if (v < min) min = v
        if (v > max) max = v
      }
    } catch {
      continue
    }
  }
  // The values are float32: round to their precision, so a record reads 3.38, not 3.380000114440918.
  const f32 = (v: number) => Number(v.toPrecision(7))
  return min <= max ? { min: f32(min), max: f32(max) } : null
}

const spectrum: PymCommand = {
  name: 'spectrum',
  params: [
    { name: 'expression', default: 'count' },
    { name: 'palette', default: 'rainbow' },
    { name: 'selection', default: '(all)' },
    { name: 'minimum', default: '' },
    { name: 'maximum', default: '' },
    { name: 'byres', default: '0' },
    { name: 'quiet', default: '1' },
    { name: 'interpolation', default: 'rgb' },
  ],
  mode: 'strict',
  mutates: true,
  summary: 'Colour what the console draws by B-factor, occupancy or residue number.',
  completions: [null, null, { source: 'selections', description: 'selection', suffix: '' }],
  async run(ctx, args, cc) {
    const plan = planSpectrum(args.expression, args.palette)
    if ('error' in plan) return { ok: false, error: plan.error }

    const range = { min: null as number | null, max: null as number | null }
    for (const key of ['minimum', 'maximum'] as const) {
      if (args[key].trim() === '') continue
      const v = toNumber(args[key])
      if (v === null) return { ok: false, error: `Error: ${key} must be a number` }
      range[key === 'minimum' ? 'min' : 'max'] = v
    }
    if ((plan.by === 'count' || plan.by === 'resi') && (range.min !== null || range.max !== null)) {
      cc.warn('spectrum: minimum / maximum apply to b and q only here')
    }
    if (!isDefaulted(args.byres, '0')) cc.warn('spectrum: byres is ignored')

    const sels = moleculeSelections(ctx, cc.sceneId, args.selection)
    if (!sels.ok) return sels
    if ((plan.by === 'b' || plan.by === 'q') && (range.min === null || range.max === null)) {
      // The range of every molecule coloured, together, where not given (PyMOL's own range).
      const own = valueRange(ctx, cc.sceneId, sels.items.map((i) => i.obj.uid), plan.by === 'b' ? 'bfac' : 'occ')
      if (own) {
        range.min ??= own.min
        range.max ??= own.max
      }
    }
    return colourBy(ctx, cc, sels.items, plan, range)
  },
}

/**
 * Colour the atoms of each molecule selection by `plan` (`set_atom_colors_by`),
 * the atoms' own colours every representation shows.
 */
async function colourBy(
  ctx: WorkerContext,
  cc: CmdContext,
  items: readonly MoleculeSelection[],
  plan: SpectrumPlan,
  range: { min: number | null; max: number | null },
): Promise<CmdOutcome> {
  for (const { obj, selStr } of items) {
    const res = await runOp(ctx, cc, 'set_atom_colors_by', {
      objId: obj.uid,
      selection: selStr,
      by: plan.by,
      colors: plan.colors.join(','),
      minimum: range.min,
      maximum: range.max,
      perChain: plan.perChain ?? false,
    })
    if (!res.ok) return { ok: false, error: `Error: could not colour "${obj.name}"` }
  }
  return { ok: true }
}

/**
 * Rainbow colouring by residue, blue to red: `util.rainbow`, and per chain
 * `util.chainbow`.
 */
export async function rainbowColour(ctx: WorkerContext, cc: CmdContext, selection: string, perChain: boolean): Promise<CmdOutcome> {
  const sels = moleculeSelections(ctx, cc.sceneId, selection)
  if (!sels.ok) return sels
  const plan = planSpectrum('resi', 'rainbow') as SpectrumPlan
  return colourBy(ctx, cc, sels.items, { ...plan, perChain }, { min: null, max: null })
}

export const COLOR_COMMANDS: PymCommand[] = [setColor, spectrum]

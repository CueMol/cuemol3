/**
 * @file plugins/pymol-console/worker/commands/repSettings.ts
 * @description PyMOL settings that belong to one representation, such as
 * `stick_radius` or `cartoon_transparency`.
 *
 * In PyMOL these are settings with a global value and optional per-object
 * values, read whenever a representation is drawn. In CueMol the same
 * quantity is a property of the renderer that draws that representation.
 * The console owns one renderer per object per representation (`pym:<rep>`,
 * see repCommands.ts), so a setting maps onto a property of those renderers:
 *
 *   set stick_radius, 0.3, obj  ->  bondw of obj's pym:sticks
 *   set stick_radius, 0.3       ->  bondw of every pym:sticks, and of the
 *                                   ones made later in this scene
 *
 * The second form is why a global value is remembered per scene: a PyMOL
 * script sets its settings first and shows the representations afterwards.
 * The remembered value lives only in this session; what reaches the file
 * is the renderer property it was written to.
 *
 * Only settings whose CueMol property means the same quantity in the same
 * unit are listed.
 */

import { getGenericProps } from '@renderer/worker/server/plugin-api/scene'
import { recordedPropPath } from '@renderer/worker/server/plugin-api/catalog'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import type { CmdContext, CmdOutcome } from './types'
import { OWNED, renderersOf } from './shown'
import { molecules } from './names'
import { runOp, toNumber } from './helpers'
import { showMolColour } from './colours'
import { parseRgb } from './colorCommands'
import { toCueMolColor } from './pymolColors'

/** A PyMOL setting carried by the console renderer of one representation. */
export interface RepSetting {
  /** The console representation (`pym:<rep>`) whose renderer carries it. */
  rep: string
  /** Further representations carrying it (`pym:nucl` draws the nucleic part of the cartoon). */
  alsoReps?: readonly string[]
  /** The renderer property. */
  prop: string
  /** Further properties written with the same value. */
  alsoProps?: readonly string[]
  /**
   * How the typed value is read; `custom` goes through `write`. `paint` is a
   * colour for the whole representation in front of the atoms' own
   * (`* -> <colour>` before `* -> $molcol`); `-1` / `default` takes it off.
   */
  kind: 'real' | 'transparency' | 'positive' | 'color' | 'custom' | 'paint'
  /**
   * For `custom`: the property writes a typed value means, or null when it
   * is not a valid value. `prop` / `alsoProps` are then what `unset` resets
   * and `get` reads. `pxPerAngstrom` is the active view's scale now.
   */
  write?: (raw: string, pxPerAngstrom: number) => [string, string][] | null
}

/**
 * A PyMOL on/off value (`on`, `off`, `true`, `false`), or null. A number is
 * on unless it is 0: some of these settings are floats in PyMOL
 * (`set valence, 0.1`).
 */
export function onOff(raw: string): boolean | null {
  const v = raw.trim().toLowerCase()
  if (['on', 'true', 'yes'].includes(v)) return true
  if (['off', 'false', 'no'].includes(v)) return false
  const n = toNumber(v)
  return n === null ? null : n !== 0
}

/** A colour as a renderer property takes it, or null. */
function colourValue(raw: string): string | null {
  return parseRgb(raw) ?? toCueMolColor(raw)
}

/**
 * PyMOL's label fonts (`label_font_id`), as CueMol's font family, weight
 * and style: 5-8 sans, 9-10 and 15-16 serif, 11-14 mono, with the bold and
 * oblique variants.
 */
const LABEL_FONTS: Readonly<Record<string, [string, string, string]>> = {
  '5': ['sans-serif', 'normal', 'normal'],
  '6': ['sans-serif', 'normal', 'italic'],
  '7': ['sans-serif', 'bold', 'normal'],
  '8': ['sans-serif', 'bold', 'italic'],
  '9': ['serif', 'normal', 'normal'],
  '10': ['serif', 'bold', 'normal'],
  '11': ['monospace', 'normal', 'normal'],
  '12': ['monospace', 'normal', 'italic'],
  '13': ['monospace', 'bold', 'normal'],
  '14': ['monospace', 'bold', 'italic'],
  '15': ['serif', 'normal', 'italic'],
  '16': ['serif', 'bold', 'italic'],
}

/**
 * The settings, by PyMOL name.
 *
 * PyMOL's transparency is CueMol's alpha the other way round. A PyMOL stick
 * has no ball (`stick_ball` is off): its joints are capped at the stick
 * radius, so `stick_radius` sets the ball radius too and the balls never
 * end up thinner than the sticks. `label_size`
 * is in points in both, except that a negative PyMOL size means angstroms,
 * which CueMol has no counterpart for, so only a positive size is taken.
 */
export const REP_SETTINGS: Readonly<Record<string, RepSetting>> = {
  stick_radius: { rep: 'sticks', prop: 'bondw', alsoProps: ['sphr'], kind: 'positive' },
  stick_transparency: { rep: 'sticks', prop: 'alpha', kind: 'transparency' },
  line_width: { rep: 'lines', prop: 'width', kind: 'positive' },
  sphere_transparency: { rep: 'spheres', prop: 'alpha', kind: 'transparency' },
  cartoon_transparency: { rep: 'cartoon', alsoReps: ['nucltube', 'nucl'], prop: 'alpha', kind: 'transparency' },
  // A colour for the whole representation over the atoms' colours.
  cartoon_color: { rep: 'cartoon', alsoReps: ['nucltube', 'nucl'], prop: 'coloring', kind: 'paint' },
  stick_color: { rep: 'sticks', prop: 'coloring', kind: 'paint' },
  sphere_color: { rep: 'spheres', prop: 'coloring', kind: 'paint' },
  surface_color: { rep: 'surface', prop: 'coloring', kind: 'paint' },
  line_color: { rep: 'lines', prop: 'coloring', kind: 'paint' },
  transparency: { rep: 'surface', prop: 'alpha', kind: 'transparency' },
  solvent_radius: { rep: 'surface', prop: 'proberad', kind: 'positive' },
  label_size: { rep: 'labels', prop: 'font_size', kind: 'positive' },
  label_color: { rep: 'labels', prop: 'color', kind: 'color' },
  // An outline around the label text, 1 px wide as PyMOL draws it; -1
  // (default) is none.
  label_outline_color: {
    rep: 'labels', prop: 'outline_color', alsoProps: ['outline_width'], kind: 'custom',
    write: (raw) => {
      if (raw.trim() === '-1' || raw.trim().toLowerCase() === 'default') return [['outline_width', '0']]
      const c = colourValue(raw)
      return c === null ? null : [['outline_color', c], ['outline_width', '1']]
    },
  },
  label_font_id: {
    rep: 'labels', prop: 'font_name', alsoProps: ['font_weight', 'font_style'], kind: 'custom',
    write: (raw) => {
      const f = LABEL_FONTS[raw.trim()]
      return f ? [['font_name', f[0]], ['font_weight', f[1]], ['font_style', f[2]]] : null
    },
  },
  // Double and triple bonds of sticks (lines draw them already).
  valence: {
    rep: 'sticks', prop: 'valbond_mode', kind: 'custom',
    write: (raw) => {
      const on = onOff(raw)
      return on === null ? null : [['valbond_mode', on ? 'type1' : 'off']]
    },
  },
  // The inner face of helices and the edges of sheets, in one colour; -1 is off.
  cartoon_highlight_color: {
    rep: 'cartoon', prop: 'helix_usebackcol', alsoProps: ['helix_backcol', 'sheet_usesidecol', 'sheet_sidecol'], kind: 'custom',
    write: (raw) => {
      if (raw.trim() === '-1' || raw.trim().toLowerCase() === 'default') return [['helix_usebackcol', 'false'], ['sheet_usesidecol', 'false']]
      const c = colourValue(raw)
      return c === null ? null : [['helix_usebackcol', 'true'], ['helix_backcol', c], ['sheet_usesidecol', 'true'], ['sheet_sidecol', c]]
    },
  },
  // Colours change sharply between residues rather than blending.
  cartoon_discrete_colors: {
    rep: 'cartoon', alsoReps: ['nucltube', 'nucl'], prop: 'smoothcolor', kind: 'custom',
    write: (raw) => {
      const on = onOff(raw)
      return on === null ? null : [['smoothcolor', on ? 'false' : 'true']]
    },
  },
  // A label's offset in angstroms; CueMol's is in pixels on the screen, so
  // it is converted at the view's scale when set (a later zoom does not
  // follow). z (towards the viewer) has no counterpart.
  label_position: {
    rep: 'labels', prop: 'dispx', alsoProps: ['dispy'], kind: 'custom',
    write: (raw, pxPerAngstrom) => {
      const v = raw.replace(/[()[\]\s]/g, '').split(',').map(Number)
      if (v.length !== 3 || v.some((x) => !Number.isFinite(x))) return null
      return [['dispx', String(v[0] * pxPerAngstrom)], ['dispy', String(-v[1] * pxPerAngstrom)]]
    },
  },
  // The nucleic-acid backbone tube (`pym:nucltube`).
  cartoon_tube_radius: { rep: 'nucltube', prop: 'section.width', kind: 'positive' },
  // 0 solid, 1 dots, 2 mesh.
  surface_type: {
    rep: 'surface', prop: 'drawmode', kind: 'custom',
    write: (raw) => {
      const mode = { '0': 'fill', '1': 'point', '2': 'line' }[raw.trim()]
      return mode === undefined ? null : [['drawmode', mode]]
    },
  },
}

/**
 * Pixels per angstrom on the active view now: its height over the height of
 * the scene it shows (the camera's zoom). 1 when there is no view.
 */
function pxPerAngstrom(ctx: WorkerContext, cc: CmdContext): number {
  const v = ctx.sceMgr?.getView(cc.viewId) as unknown as { height?: number; zoom?: number } | null
  const h = Number(v?.height)
  const zoom = Number(v?.zoom)
  return h > 0 && zoom > 0 ? h / zoom : 1
}

/** Every property a setting writes. */
function propsOf(setting: RepSetting): string[] {
  return [setting.prop, ...(setting.alsoProps ?? [])]
}

/** A value ready for the renderer property. */
type PropValue = number | string

/** The global values set in each scene, by PyMOL name, as typed. */
const remembered = new Map<number, Map<string, string>>()

/** Whether a `paint` value takes the colour off (PyMOL's -1 / default). */
function isDefaultColour(raw: string): boolean {
  const v = raw.trim().toLowerCase()
  return v === '-1' || v === 'default'
}

/** The property writes a typed value means, or null when it is not valid. */
function writesOf(setting: RepSetting, raw: string, pxPerAngstrom = 1): [string, string][] | null {
  if (setting.kind === 'custom') return setting.write?.(raw, pxPerAngstrom) ?? null
  // Written by paintRep, not as properties.
  if (setting.kind === 'paint') return isDefaultColour(raw) || colourValue(raw) !== null ? [] : null
  const value = toPropValue(setting, raw)
  return value === null ? null : propsOf(setting).map((p) => [p, String(value)])
}

/** Read the typed value as the property value, or null when it is not one. */
export function toPropValue(setting: RepSetting, raw: string): PropValue | null {
  if (setting.kind === 'custom') return null
  if (setting.kind === 'color') return colourValue(raw)
  const n = toNumber(raw)
  if (n === null) return null
  switch (setting.kind) {
    case 'transparency':
      return n >= 0 && n <= 1 ? 1 - n : null
    case 'positive':
      return n > 0 ? n : null
    default:
      return n
  }
}

/** Show a property value the way PyMOL states the setting. */
function fromPropValue(setting: RepSetting, value: unknown): string {
  if (setting.kind === 'transparency' && typeof value === 'number') {
    // 1 - 0.7 is 0.30000000000000004; the setting was typed with a few digits.
    return String(Number((1 - value).toFixed(6)))
  }
  return String(value)
}

/**
 * A `paint` setting on one renderer: back to the atoms' own colours
 * (`showMolColour`), then the colour in front of them unless it is the default.
 */
async function paintRep(ctx: WorkerContext, cc: CmdContext, rendId: number, raw: string | null): Promise<boolean> {
  if (!(await showMolColour(ctx, cc, rendId))) return false
  const colour = raw === null || isDefaultColour(raw) ? null : colourValue(raw)
  if (colour === null) return true
  return (await runOp(ctx, cc, 'add_paint', { nodeId: rendId, nodeType: 'renderer', selection: '*', color: colour })).ok
}

/** The representations a setting is carried by. */
function repsOf(setting: RepSetting): string[] {
  return [setting.rep, ...(setting.alsoReps ?? [])]
}

/** Write a value to one renderer (`set_node_prop`, which converts it by the property's type). */
async function writeProp(ctx: WorkerContext, cc: CmdContext, rendId: number, prop: string, value: PropValue): Promise<boolean> {
  const res = await runOp(ctx, cc, 'set_node_prop', { nodeType: 'renderer', nodeId: rendId, prop, value: String(value) })
  return res.ok
}

/** Put one renderer property back to its default (`reset_prop`, by a path a replay finds again). */
export async function resetProp(
  ctx: WorkerContext,
  cc: CmdContext,
  nodeType: 'scene' | 'view' | 'object' | 'renderer',
  nodeId: number,
  prop: string,
): Promise<boolean> {
  const res = await runOp(ctx, cc, 'reset_prop', { path: recordedPropPath(ctx, cc.sceneId, nodeType, nodeId, prop) })
  return res.ok
}

/** The console renderers of `reps` on the named objects, or on all of them. */
function consoleRenderers(
  ctx: WorkerContext,
  cc: CmdContext,
  reps: readonly string[],
  objectName: string,
): { ok: true; rendIds: number[] } | { ok: false; error: string } {
  const name = objectName.trim()
  const objs = molecules(ctx, cc.sceneId, name)
  if (name !== '' && objs.length === 0) return { ok: false, error: `Error: no object named "${name}"` }
  const rendIds = objs.flatMap((o) =>
    renderersOf(ctx, cc.sceneId, o.uid)
      .filter((r) => reps.some((rep) => r.name === `${OWNED}${rep}`))
      .map((r) => r.id),
  )
  return { ok: true, rendIds }
}

/**
 * `set` of a representation setting: every matching console renderer now,
 * and, without an object name, the ones made later in this scene too.
 */
export async function setRepSetting(
  ctx: WorkerContext,
  cc: CmdContext,
  name: string,
  setting: RepSetting,
  raw: string,
  objectName: string,
): Promise<CmdOutcome> {
  // A negative PyMOL label size is in angstroms; CueMol's is in points only.
  if (name === 'label_size' && (toNumber(raw) ?? 0) < 0) {
    return { ok: false, error: 'Error: label_size: a size in angstroms (negative) is not supported; give points', unsupported: true }
  }
  const writes = writesOf(setting, raw, pxPerAngstrom(ctx, cc))
  if (writes === null) return { ok: false, error: `Error: "${raw}" is not a valid value for ${name}` }
  const found = consoleRenderers(ctx, cc, repsOf(setting), objectName)
  if (!found.ok) return found
  for (const id of found.rendIds) {
    if (setting.kind === 'paint' && !(await paintRep(ctx, cc, id, raw))) {
      return { ok: false, error: `Error: could not set "${name}"` }
    }
    for (const [prop, value] of writes) {
      if (!(await writeProp(ctx, cc, id, prop, value))) {
        return { ok: false, error: `Error: could not set "${name}"` }
      }
    }
  }
  if (objectName.trim() === '') {
    const values = remembered.get(cc.sceneId) ?? new Map<string, string>()
    values.set(name, raw.trim())
    remembered.set(cc.sceneId, values)
  }
  return { ok: true }
}

/**
 * `get` of a representation setting: the global value when one was set,
 * otherwise what the first matching console renderer carries.
 */
export function getRepSetting(
  ctx: WorkerContext,
  cc: CmdContext,
  name: string,
  setting: RepSetting,
  objectName: string,
): CmdOutcome {
  const global = objectName.trim() === '' ? remembered.get(cc.sceneId)?.get(name) : undefined
  if (global !== undefined) {
    cc.print(` get: ${name} = ${global}`)
    return { ok: true }
  }
  if (setting.kind === 'paint') {
    cc.print(` get: ${name} = default`)
    return { ok: true }
  }
  const found = consoleRenderers(ctx, cc, repsOf(setting), objectName)
  if (!found.ok) return found
  const first = found.rendIds[0]
  const props = first === undefined ? null : getGenericProps(ctx, { sceneId: cc.sceneId, nodeId: first, nodeType: 'renderer' })
  const entry = props?.ok ? props.entries.find((e) => e.key === setting.prop) : undefined
  if (!entry) return { ok: false, error: `Error: ${name}: no ${setting.rep} shown yet` }
  cc.print(` get: ${name} = ${fromPropValue(setting, entry.value)}`)
  return { ok: true }
}

/** `unset` of a representation setting: back to the renderer default. */
export async function unsetRepSetting(
  ctx: WorkerContext,
  cc: CmdContext,
  name: string,
  setting: RepSetting,
  objectName: string,
): Promise<CmdOutcome> {
  const found = consoleRenderers(ctx, cc, repsOf(setting), objectName)
  if (!found.ok) return found
  for (const id of found.rendIds) {
    if (setting.kind === 'paint') {
      if (!(await paintRep(ctx, cc, id, null))) return { ok: false, error: `Error: could not unset "${name}"` }
      continue
    }
    for (const prop of propsOf(setting)) {
      if (!(await resetProp(ctx, cc, 'renderer', id, prop))) return { ok: false, error: `Error: could not unset "${name}"` }
    }
  }
  if (objectName.trim() === '') remembered.get(cc.sceneId)?.delete(name)
  return { ok: true }
}

/** Give a console renderer just made the global values set for its representation. */
export async function applyRememberedSettings(ctx: WorkerContext, cc: CmdContext, rep: string, rendId: number): Promise<void> {
  const values = remembered.get(cc.sceneId)
  if (!values) return
  for (const [name, raw] of values) {
    const setting = REP_SETTINGS[name]
    if (!setting || !repsOf(setting).includes(rep)) continue
    if (setting.kind === 'paint') await paintRep(ctx, cc, rendId, raw)
    for (const [prop, value] of writesOf(setting, raw, pxPerAngstrom(ctx, cc)) ?? []) await writeProp(ctx, cc, rendId, prop, value)
  }
}

/** Give the console renderers of a freshly loaded object the global values set. */
export async function applyRememberedToObject(ctx: WorkerContext, cc: CmdContext, objectName: string): Promise<void> {
  if (!remembered.get(cc.sceneId)?.size) return
  for (const obj of molecules(ctx, cc.sceneId, objectName)) {
    for (const r of renderersOf(ctx, cc.sceneId, obj.uid)) {
      if (r.name.startsWith(OWNED)) await applyRememberedSettings(ctx, cc, r.name.slice(OWNED.length), r.id)
    }
  }
}

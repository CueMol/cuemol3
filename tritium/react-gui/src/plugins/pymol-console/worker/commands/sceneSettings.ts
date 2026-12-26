/**
 * @file plugins/pymol-console/worker/commands/sceneSettings.ts
 * @description PyMOL settings that are about the whole picture rather than
 * one representation: outlines (`ray_trace_mode`), the measurement dashes,
 * the png background, and the ones CueMol already behaves as.
 *
 * Each maps onto something CueMol has:
 *
 *   ray_trace_mode 1-3, ray_trace_color -> every renderer's outline
 *                                           (`egtype` edges, `egcolor`), as
 *                                           the ChimeraX console's silhouettes
 *   dash_width, dash_color              -> the measurement renderers
 *                                           (`atomintr` `width` / `color`)
 *   ray_opaque_background 0             -> a transparent png
 *   depth_cue 1, fog 1, ray_shadow 0,   -> accepted: CueMol always fades with
 *   ray_trace_fog 1                        depth and draws no shadows
 *
 * The values are remembered per scene, as PyMOL scripts set them before the
 * representations exist; console renderers made later get them too
 * (`applySceneLook`). PyMOL draws outlines only when ray tracing; CueMol
 * draws them live, which is what a script asking for them wants to see.
 */

import { getGenericProps } from '@renderer/worker/server/plugin-api/scene'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import type { CmdContext, CmdOutcome } from './types'
import { frontColour } from './colours'
import { molecules } from './names'
import { renderersOf } from './shown'
import { runOp, toNumber } from './helpers'
import { parseRgb } from './colorCommands'
import { toCueMolColor } from './pymolColors'

/** The values set in each scene, by PyMOL name, as typed. */
const remembered = new Map<number, Map<string, string>>()

function valuesOf(sceneId: number): Map<string, string> {
  let v = remembered.get(sceneId)
  if (!v) {
    v = new Map()
    remembered.set(sceneId, v)
  }
  return v
}

/** A PyMOL on/off value, or null. A number is on unless it is 0 (`set fog, -1000`). */
function onOff(raw: string): boolean | null {
  const v = raw.trim().toLowerCase()
  if (['on', 'true', 'yes'].includes(v)) return true
  if (['off', 'false', 'no'].includes(v)) return false
  const n = toNumber(v)
  return n === null ? null : n !== 0
}

function colourValue(raw: string): string | null {
  return parseRgb(raw) ?? toCueMolColor(raw)
}

/** Renderer types that draw no outline (as the ChimeraX console skips them). */
const NO_EDGE = new Set(['atomintr', '*selection', '*namelabel', 'nameLabel', '*group'])

/** Every renderer of the molecules, with its type. */
function allRenderers(ctx: WorkerContext, sceneId: number): { id: number; type: string }[] {
  return molecules(ctx, sceneId).flatMap((m) => renderersOf(ctx, sceneId, m.uid).map((r) => ({ id: r.id, type: r.className })))
}

/** Angstroms per pixel at the view centre: CueMol's outline width is in angstroms. */
function pixelSize(ctx: WorkerContext, viewId: number): number {
  const v = ctx.sceMgr.getView(viewId) as unknown as { zoom?: number; height?: number } | null
  return (v?.zoom ?? 0) / Math.max(1, v?.height ?? 1)
}

/** The property writes the remembered values mean for one renderer of `type`. */
function writesFor(ctx: WorkerContext, cc: CmdContext, type: string): [string, string][] {
  if (type === 'atomintr') return measurementWrites(ctx, cc)
  const v = remembered.get(cc.sceneId)
  if (!v) return []
  const out: [string, string][] = []
  if (NO_EDGE.has(type)) return out
  const mode = v.get('ray_trace_mode')
  if (mode !== undefined) {
    const on = mode !== '0'
    out.push(['egtype', on ? 'edges' : 'none'])
    // One pixel at the current zoom; CueMol's default is a fraction of one.
    if (on) out.push(['eglinew', String(pixelSize(ctx, cc.viewId))])
  }
  const c = v.has('ray_trace_color') ? colourValue(v.get('ray_trace_color') as string) : null
  if (c) out.push(['egcolor', c])
  return out
}

/**
 * A measurement's look: PyMOL's defaults (the values of the `PymAtomIntr`
 * style the PSE importer uses: 14 px text in the "front" colour, one
 * decimal, 2.5 px lines), then what the scene set.
 */
function measurementWrites(ctx: WorkerContext, cc: CmdContext): [string, string][] {
  const v = remembered.get(cc.sceneId) ?? new Map<string, string>()
  const digit = (name: string): string | null => {
    const n = v.has(name) ? toNumber(v.get(name) as string) : null
    return n !== null && n >= 0 ? String(Math.round(n)) : null
  }
  const out: [string, string][] = [
    ['font_size', '14'],
    ['labelcolor', frontColour(ctx, cc.sceneId)],
    ['digits', digit('label_distance_digits') ?? digit('label_digits') ?? '1'],
    ['width', v.get('dash_width') ?? '2.5'],
  ]
  const c = v.has('dash_color') ? colourValue(v.get('dash_color') as string) : null
  if (c) out.push(['color', c])
  // no gap: a solid line (a stipple length below zero)
  if (v.has('dash_gap') && toNumber(v.get('dash_gap') as string) === 0) out.push(['stipple0', '-1'])
  return out
}

/** Write the remembered values to one renderer; a property it lacks is skipped. */
async function apply(ctx: WorkerContext, cc: CmdContext, id: number, type: string): Promise<void> {
  const writes = writesFor(ctx, cc, type)
  if (writes.length === 0) return
  const props = getGenericProps(ctx, { sceneId: cc.sceneId, nodeId: id, nodeType: 'renderer' })
  const current = new Map(props.ok ? props.entries.map((e) => [e.key, e.value] as const) : [])
  // A measurement gets its look again after every measurement drawn, so a
  // value it already has is not written (nor recorded) again.
  const same = (prop: string, value: string): boolean => {
    const cur = current.get(prop)
    if (typeof cur === 'number') return cur === Number(value)
    return typeof cur === 'string' && cur.toLowerCase() === value.toLowerCase()
  }
  for (const [prop, value] of writes) {
    if (current.has(prop) && !same(prop, value)) {
      await runOp(ctx, cc, 'set_node_prop', { nodeType: 'renderer', nodeId: id, prop, value })
    }
  }
}

/** Give a renderer the console just made (or a measurement just drawn) the scene's look. */
export async function applySceneLook(ctx: WorkerContext, cc: CmdContext, rendId: number, type: string): Promise<void> {
  await apply(ctx, cc, rendId, type)
}

/** Give every measurement renderer PyMOL's look and the scene's dash settings (after a measurement is drawn). */
export async function applyDashLook(ctx: WorkerContext, cc: CmdContext): Promise<void> {
  for (const r of allRenderers(ctx, cc.sceneId)) if (r.type === 'atomintr') await apply(ctx, cc, r.id, r.type)
}

/** Whether a png of this scene keeps its background (`ray_opaque_background`). */
export function opaqueBackground(sceneId: number): boolean {
  return remembered.get(sceneId)?.get('ray_opaque_background') !== '0'
}

/** A setting CueMol always behaves as `fixed` for: that value is accepted, the other skipped. */
function fixedSetting(fixed: boolean, why: string) {
  return async (_ctx: WorkerContext, _cc: CmdContext, name: string, raw: string): Promise<CmdOutcome> => {
    const on = onOff(raw)
    if (on === null) return { ok: false, error: `Error: "${raw}" is not a valid value for ${name}` }
    if (on === fixed) return { ok: true }
    return { ok: false, error: `Error: "${name}" cannot be turned ${on ? 'on' : 'off'}: ${why}`, unsupported: true }
  }
}

/** A setting kept for the scene and written to the renderers it is about. */
function lookSetting(valid: (raw: string) => boolean, types: (type: string) => boolean) {
  return async (ctx: WorkerContext, cc: CmdContext, name: string, raw: string): Promise<CmdOutcome> => {
    if (!valid(raw)) return { ok: false, error: `Error: "${raw}" is not a valid value for ${name}` }
    valuesOf(cc.sceneId).set(name, raw.trim())
    for (const r of allRenderers(ctx, cc.sceneId)) if (types(r.type)) await apply(ctx, cc, r.id, r.type)
    return { ok: true }
  }
}

const positive = (raw: string): boolean => (toNumber(raw) ?? 0) > 0
const isColour = (raw: string): boolean => colourValue(raw) !== null
const outlined = (type: string): boolean => type !== 'atomintr' && !NO_EDGE.has(type)
const measurement = (type: string): boolean => type === 'atomintr'

type SceneSettingHandler = (ctx: WorkerContext, cc: CmdContext, name: string, raw: string) => Promise<CmdOutcome>

/** The settings, by PyMOL name. */
export const SCENE_SETTINGS: Readonly<Record<string, SceneSettingHandler>> = {
  depth_cue: fixedSetting(true, 'CueMol always fades with depth'),
  fog: fixedSetting(true, 'CueMol always fades with depth'),
  ray_trace_fog: fixedSetting(true, 'CueMol always fades with depth'),
  ray_shadow: fixedSetting(false, 'CueMol draws no shadows'),
  ray_trace_mode: lookSetting((raw) => ['0', '1', '2', '3'].includes(raw.trim()), outlined),
  ray_trace_color: lookSetting(isColour, outlined),
  dash_width: lookSetting(positive, measurement),
  dash_color: lookSetting(isColour, measurement),
  dash_gap: lookSetting((raw) => (toNumber(raw) ?? -1) >= 0, measurement),
  label_digits: lookSetting((raw) => toNumber(raw) !== null, measurement),
  label_distance_digits: lookSetting((raw) => toNumber(raw) !== null, measurement),
  ray_opaque_background: async (_ctx, cc, name, raw) => {
    const on = onOff(raw)
    if (on === null) return { ok: false, error: `Error: "${raw}" is not a valid value for ${name}` }
    valuesOf(cc.sceneId).set(name, on ? '1' : '0')
    return { ok: true }
  },
}

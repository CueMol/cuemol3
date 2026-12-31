/**
 * @file plugins/chimerax-console/worker/commands/mapCommands.ts
 * @description `volume` (how a density map is drawn), `volume zone` /
 * `volume unzone`, and ChimeraX's map operations, refused.
 *
 * A map is drawn by the renderers File > Open gave it (`contour` for a mesh,
 * `isosurf` for a surface); the console makes no `chx:` renderer for maps
 * and writes the settings onto those (`map/volumecommand.py`):
 *
 * - `level`: the renderer's `level`, in the map's own values as ChimeraX's;
 *   one level per renderer, so several are refused. `sdLevel x` and
 *   `rmsLevel x` are turned into that value from the map's mean and standard
 *   deviation (mean + x*sd, and x*sqrt(mean^2 + sd^2)), as ChimeraX does;
 *   CueMol's `siglevel` is not used, since on a cryo-EM map it is a top
 *   fraction, not sigmas. The statistics are the whole map's, ChimeraX's
 *   the region drawn at the current step (the same for a whole map).
 * - `encloseVolume V` / `fastEncloseVolume V` (A^3): the level that encloses
 *   the volume, counted in grid points over the whole map
 *   (`DensityMap::getLevelForEnclosedVolume`). That is ChimeraX's
 *   `fastEncloseVolume`; its `encloseVolume` measures the volume inside the
 *   surface, so here it is an approximation and says so.
 * - `capFaces`: the surface renderer's `cap_mode` (on / off).
 * - `style mesh|surface`: `set_renderer_type` between `contour` and
 *   `isosurf` (it keeps the renderer's settings). `image` is refused.
 * - `step`: the renderer's `lod`. It thins an `isosurf`, and a `contour`
 *   only when it draws the whole map (`region_mode` full): over a box a
 *   contour is always drawn at step 1, so a larger step there is refused
 *   rather than written for nothing.
 * - `region all`: `region_mode` full. Grid index ranges are refused.
 * - `volume zone`: the renderer's molecule boundary (`bndry_molname`,
 *   `bndry_sel`, `bndry_rng`), which is one molecule's atoms. `unzone`
 *   empties the molecule name -- an empty selection would mean every atom
 *   of the molecule -- and draws the whole map again.
 * - `volume gaussian` / `volume sharpen`: the map's own filter (`set_map_filter`).
 *   ChimeraX makes a new map and hides the old one; here the map itself is
 *   filtered, so a second command replaces the first instead of stacking.
 *   ChimeraX's `bfactor B` is a Gaussian of sdev = sqrt(B / (3 * 8 pi^2))
 *   (`vopcommand.py`), a third of the crystallographic B CueMol uses.
 */

import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { objectNodes, rendererNodesOf } from '@renderer/worker/server/plugin-api/catalog'
import { getGenericProps, getSceneOrNull } from '@renderer/worker/server/plugin-api/scene'
import type { CmdContext, CmdOutcome } from '@plugins/console/worker/dialect-api'
import { BoolArg, ColorArg, EnumOf, FloatArg, NoArg, RestOfLine, SpecArg, StringArg } from '../cli/argTypes'
import { chxCommand } from '../cli/command'
import type { ChxCommand } from '../cli/command'
import { splitColorArg } from '../colors'
import { runOp } from '../runOp'
import { targetsOf } from '../targets'
import type { NumberedObject } from '../models'
import { objectsOf } from './fileCommands'
import { unsupported, warnIgnored } from './warn'

/** The map renderer types `volume` acts on, and the style each draws. */
const MAP_STYLES: Readonly<Record<string, 'mesh' | 'surface'>> = { contour: 'mesh', gpu_mapmesh: 'mesh', isosurf: 'surface' }

/** The renderer type for a ChimeraX style. */
const STYLE_TYPES = { mesh: 'contour', surface: 'isosurf' } as const

/** The steps CueMol's `lod` has. */
const LOD_STEPS = ['1', '2', '4', '8']

/** One map renderer, with what `volume` reads of it. */
interface MapRend {
  id: number
  type: string
  /** The region it draws now (`box` or `full`). */
  region: string
}

/** A renderer property read as text. */
function propOf(ctx: WorkerContext, sceneId: number, rendId: number, key: string): string {
  const props = getGenericProps(ctx, { sceneId, nodeId: rendId, nodeType: 'renderer' })
  const v = props.ok ? props.entries.find((e) => e.key === key)?.value : undefined
  return v === null || v === undefined ? '' : String(v)
}

/** The map renderers of an object (none for a molecule). */
function mapRenderers(ctx: WorkerContext, sceneId: number, objUid: number): MapRend[] {
  const obj = objectNodes(ctx, sceneId).find((o) => o.id === objUid)
  if (!obj) return []
  const out: MapRend[] = []
  for (const n of rendererNodesOf(obj)) {
    if (n.type !== 'renderer') continue
    const type = propOf(ctx, sceneId, n.id, 'type_name')
    if (type in MAP_STYLES) out.push({ id: n.id, type, region: propOf(ctx, sceneId, n.id, 'region_mode_resolved') })
  }
  return out
}

/** The maps a specification names (every map for none), each with its renderers. */
function mapsOf(ctx: WorkerContext, sceneId: number, spec: string): { ok: true; maps: { obj: NumberedObject; rends: MapRend[] }[] } | { ok: false; error: string } {
  const found = objectsOf(ctx, sceneId, spec)
  if (!found.ok) return found
  const maps = found.objs.map((obj) => ({ obj, rends: mapRenderers(ctx, sceneId, obj.uid) })).filter((m) => m.rends.length > 0)
  if (maps.length === 0) return { ok: false, error: `Error: volume: no map${spec.trim() === '' ? '' : ` in "${spec}"`}` }
  return { ok: true, maps }
}

/** Set one renderer property. */
function setProp(ctx: WorkerContext, cc: CmdContext, rendId: number, prop: string, value: string) {
  return runOp(ctx, cc, 'set_node_prop', { nodeType: 'renderer', nodeId: rendId, prop, value })
}

/** ChimeraX's first map colour (`map/defaultsettings.py`, 0.7 grey). */
const XRAY_MAP_COLOR = '#b2b2b2'

/**
 * The line width of an X-ray map's mesh (pixels; CueMol's default is 1).
 * CueMol's mesh lines are unlit and uniform, so at 1 pixel the whole-map
 * mesh ChimeraX shows reads as a solid block; thinner lines keep it legible.
 * ChimeraX's lit, tube-like mesh is not copied.
 */
const XRAY_MESH_WIDTH = 0.5

/** The fraction of grid points ChimeraX's initial level encloses (`volume.py` `initial_surface_levels`). */
const XRAY_TOP_FRACTION = 0.01

/**
 * Draw a map just opened as ChimeraX draws an X-ray map it fetches
 * (`eds_fetch.py`: a mesh in the first map colour over the whole map, at the
 * level enclosing the top 1% of the grid points), instead of CueMol's
 * crystallographic default (a blue box about the view centre at 1 sigma).
 */
export async function applyXrayMapDefaults(ctx: WorkerContext, cc: CmdContext, obj: NumberedObject): Promise<CmdOutcome> {
  const map = getSceneOrNull(ctx, cc.sceneId)?.getObject(obj.uid) as unknown as { getLevelAtTopFraction?: (f: number) => number } | null
  let level: number | null = null
  try {
    const v = map?.getLevelAtTopFraction?.(XRAY_TOP_FRACTION)
    level = typeof v === 'number' && Number.isFinite(v) ? v : null
  } catch {
    level = null
  }
  for (const r of mapRenderers(ctx, cc.sceneId, obj.uid)) {
    const region = await setProp(ctx, cc, r.id, 'region_mode', 'full')
    if (!region.ok) return region
    if (MAP_STYLES[r.type] === 'mesh') {
      const width = await setProp(ctx, cc, r.id, 'width', String(XRAY_MESH_WIDTH))
      if (!width.ok) return width
    }
    if (level !== null) {
      const lv = await setProp(ctx, cc, r.id, 'level', String(level))
      if (!lv.ok) return lv
    }
    const colored = await runOp(ctx, cc, 'set_map_contour', { rendId: r.id, color: XRAY_MAP_COLOR })
    if (!colored.ok) return colored
  }
  return { ok: true }
}

/** The keywords `volume` reads but does not act on. */
const VOLUME_IGNORED = ['subdivide', 'subdivisionLevels', 'smoothLines', 'squareMesh', 'meshLighting', 'brightness', 'dimTransparency']

/**
 * The keywords `volume` does not do, with the reason. Each is display
 * settings of its own, so it is skipped with a warning and the rest of the
 * command (colour, step, level...) is applied.
 */
const VOLUME_REFUSED: Readonly<Record<string, string>> = {
  surfaceLevels: 'a CueMol map renderer draws one level; give level once',
  meshLevels: 'a CueMol map renderer draws one level; give level once',
  imageLevels: 'image style is not supported',
  showOutlineBox: 'not supported yet',
}

/** A level given in the map's statistics: `sdLevel` or `rmsLevel`, and its factor. */
interface StatLevel {
  kind: 'sd' | 'rms'
  factor: number
}

/**
 * Read `sdLevel` / `rmsLevel` (a number, or ChimeraX's `level,brightness`,
 * whose brightness is dropped). One level per renderer: with `level` too,
 * `level` wins.
 */
function readStatLevel(args: Record<string, string>): { ok: true; level: StatLevel | null } | { ok: false; error: string } {
  const given = (['sd', 'rms'] as const).filter((k) => args[`${k}Level`] !== '')
  if (given.length === 0) return { ok: true, level: null }
  if (given.length > 1 || args.level !== '') return { ok: false, error: 'Error: volume: give one of level, sdLevel and rmsLevel (a CueMol map renderer draws one level)' }
  const kind = given[0]
  const factor = Number(args[`${kind}Level`].split(',')[0])
  if (!Number.isFinite(factor)) return { ok: false, error: `Error: volume: ${kind}Level is a number` }
  return { ok: true, level: { kind, factor } }
}

/** The map's own value for a level given in its statistics (`volumecommand.py` `level_and_color_settings`). */
function levelFromStats(ctx: WorkerContext, sceneId: number, objUid: number, l: StatLevel): string | null {
  const props = getGenericProps(ctx, { sceneId, nodeId: objUid, nodeType: 'object' })
  const num = (key: string): number => Number(props.ok ? props.entries.find((e) => e.key === key)?.value : NaN)
  const mean = num('den_mean')
  const sd = num('den_sigma')
  const v = l.kind === 'sd' ? mean + l.factor * sd : l.factor * Math.sqrt(mean * mean + sd * sd)
  return Number.isFinite(v) ? String(v) : null
}

/**
 * Read `encloseVolume` / `fastEncloseVolume` (a volume in A^3; of several,
 * the first): null when neither is given. A renderer draws one level, so
 * they do not go with another way of giving it.
 */
function readEncloseVolume(args: Record<string, string>, cc: CmdContext): { ok: true; volume: number | null } | { ok: false; error: string } {
  const given = (['encloseVolume', 'fastEncloseVolume'] as const).filter((k) => args[k] !== '')
  if (given.length === 0) return { ok: true, volume: null }
  if (given.length > 1 || args.level !== '' || args.sdLevel !== '' || args.rmsLevel !== '') {
    return { ok: false, error: 'Error: volume: give one of level, sdLevel, rmsLevel, encloseVolume and fastEncloseVolume (a CueMol map renderer draws one level)' }
  }
  const key = given[0]
  const parts = args[key].split(',')
  const volume = Number(parts[0])
  if (!(Number.isFinite(volume) && volume > 0)) return { ok: false, error: `Error: volume: ${key} is a volume in cubic angstroms, greater than 0` }
  if (parts.length > 1) cc.warn(`volume: a CueMol map renderer draws one level; only the first ${key} is used`)
  if (key === 'encloseVolume') cc.warn('volume: encloseVolume counts grid points, as fastEncloseVolume does, instead of measuring the surface')
  return { ok: true, volume }
}

/** The map's level that encloses a volume (A^3), or null when it cannot be found. */
function levelForVolume(ctx: WorkerContext, sceneId: number, objUid: number, volume: number): string | null {
  const map = getSceneOrNull(ctx, sceneId)?.getObject(objUid) as unknown as { getLevelForEnclosedVolume?: (v: number) => number } | null
  try {
    const v = map?.getLevelForEnclosedVolume?.(volume)
    return typeof v === 'number' && Number.isFinite(v) ? String(v) : null
  } catch {
    return null
  }
}

/** `volume [spec] level / style / color / transparency / step / region / show / hide`. */
const volume = chxCommand({
  words: ['volume'],
  args: [
    { name: 'volumes', type: SpecArg, role: 'optional' },
    { name: 'level', type: FloatArg, role: 'keyword' },
    { name: 'sdLevel', type: StringArg, role: 'keyword' },
    { name: 'rmsLevel', type: StringArg, role: 'keyword' },
    { name: 'encloseVolume', type: StringArg, role: 'keyword' },
    { name: 'fastEncloseVolume', type: StringArg, role: 'keyword' },
    { name: 'capFaces', type: BoolArg, role: 'keyword' },
    { name: 'style', type: EnumOf(['mesh', 'surface', 'image']), role: 'keyword' },
    { name: 'color', type: ColorArg, role: 'keyword' },
    { name: 'transparency', type: FloatArg, role: 'keyword' },
    { name: 'step', type: StringArg, role: 'keyword' },
    { name: 'region', type: StringArg, role: 'keyword' },
    { name: 'show', type: NoArg, role: 'keyword' },
    { name: 'hide', type: NoArg, role: 'keyword' },
    ...Object.keys(VOLUME_REFUSED).map((name) => ({ name, type: StringArg, role: 'keyword' as const })),
    ...VOLUME_IGNORED.map((name) => ({ name, type: StringArg, role: 'keyword' as const, ignored: true })),
  ],
  mutates: true,
  summary: 'Set how density maps are drawn: level (or sdLevel / rmsLevel / encloseVolume), style mesh/surface, color, transparency, step, region all, show / hide.',
  async run(ctx, args, cc): Promise<CmdOutcome> {
    warnIgnored(cc, 'volume', args, VOLUME_IGNORED)
    for (const k of Object.keys(VOLUME_REFUSED)) {
      if (args[k] !== '' && !(k === 'showOutlineBox' && args[k] === 'false')) cc.warn(`volume: ${k} is not supported (${VOLUME_REFUSED[k]}); skipped`)
    }
    if (args.style === 'image') return unsupported('Error: volume: style image is not supported (CueMol draws a map as a mesh or a surface)')
    if (args.region !== '' && args.region !== 'all') {
      cc.warn('volume: a region other than all is not supported (CueMol draws a box about the centre or the whole map); skipped')
    }
    let step: string | null = null
    if (args.step !== '') {
      const parts = args.step.split(',')
      if (parts.some((p) => p !== parts[0]) || !LOD_STEPS.includes(parts[0])) {
        return { ok: false, error: 'Error: volume: step is 1, 2, 4 or 8, the same along every axis' }
      }
      step = parts[0]
    }
    if (args.transparency !== '' && !(Number(args.transparency) >= 0 && Number(args.transparency) <= 1)) {
      return { ok: false, error: 'Error: volume: transparency is 0 to 1' }
    }
    const statLevel = readStatLevel(args)
    if (!statLevel.ok) return statLevel
    const enclose = readEncloseVolume(args, cc)
    if (!enclose.ok) return enclose
    const color = args.color === '' ? null : splitColorArg(args.color)
    if (color && color.alpha !== null && color.alpha < 1) cc.warn('volume: transparency in a colour is not supported; give transparency')
    const found = mapsOf(ctx, cc.sceneId, args.volumes)
    if (!found.ok) return found
    // Checked over every renderer before anything is written.
    if (step !== null && step !== '1' && args.region !== 'all') {
      const boxed = found.maps.flatMap((m) => m.rends).find((r) => MAP_STYLES[r.type] === 'mesh' && args.style !== 'surface' && r.region !== 'full')
      if (boxed) {
        return { ok: false, error: 'Error: volume: a mesh over a box is always drawn at step 1 in CueMol; give region all (or style surface) to use a larger step' }
      }
    }
    for (const m of found.maps) {
      for (const r0 of m.rends) {
        let id = r0.id
        const style = args.style as '' | 'mesh' | 'surface'
        if (style !== '' && MAP_STYLES[r0.type] !== style) {
          const res = await runOp(ctx, cc, 'set_renderer_type', { rendId: id, rendererType: STYLE_TYPES[style] })
          if (!res.ok) return res
          id = (res.data as { rendererId: number }).rendererId
        }
        if (args.region === 'all') {
          const res = await setProp(ctx, cc, id, 'region_mode', 'full')
          if (!res.ok) return res
        }
        let level = args.level !== '' ? args.level : null
        if (statLevel.level) level = levelFromStats(ctx, cc.sceneId, m.obj.uid, statLevel.level)
        if (enclose.volume !== null) level = levelForVolume(ctx, cc.sceneId, m.obj.uid, enclose.volume)
        if (statLevel.level && level === null) return { ok: false, error: `Error: volume: the statistics of "${m.obj.name}" could not be read` }
        if (enclose.volume !== null && level === null) return { ok: false, error: `Error: volume: no level of "${m.obj.name}" for that volume was found` }
        if (level !== null) {
          const res = await setProp(ctx, cc, id, 'level', level)
          if (!res.ok) return res
        }
        if (args.capFaces !== '' && MAP_STYLES[style !== '' ? STYLE_TYPES[style] : r0.type] === 'surface') {
          const res = await setProp(ctx, cc, id, 'cap_mode', args.capFaces === 'true' ? 'on' : 'off')
          if (!res.ok) return res
        }
        if (step !== null) {
          const res = await setProp(ctx, cc, id, 'lod', `step${step}`)
          if (!res.ok) return res
        }
        if (color || args.transparency !== '') {
          const res = await runOp(ctx, cc, 'set_map_contour', {
            rendId: id,
            color: color ? color.hex : null,
            alpha: args.transparency === '' ? null : 1 - Number(args.transparency),
          })
          if (!res.ok) return res
        }
        if (args.show === 'true' || args.hide === 'true') {
          const res = await runOp(ctx, cc, 'set_visible', { nodeId: id, nodeType: 'renderer', visible: args.show === 'true' })
          if (!res.ok) return res
        }
      }
    }
    return { ok: true }
  },
})

/** `volume zone <maps> nearAtoms <atoms> [range r] [newMap false]`. */
const volumeZone = chxCommand({
  words: ['volume', 'zone'],
  args: [
    { name: 'volumes', type: SpecArg, role: 'required' },
    { name: 'nearAtoms', type: SpecArg, role: 'keyword' },
    { name: 'range', type: FloatArg, role: 'keyword', default: '3' },
    { name: 'newMap', type: BoolArg, role: 'keyword' },
    { name: 'invert', type: BoolArg, role: 'keyword' },
    { name: 'minimalBounds', type: StringArg, role: 'keyword', ignored: true },
  ],
  mutates: true,
  summary: 'Draw only the part of maps near some atoms (atoms of one model).',
  async run(ctx, args, cc): Promise<CmdOutcome> {
    warnIgnored(cc, 'volume zone', args, ['minimalBounds'])
    if (args.nearAtoms === '') return { ok: false, error: 'Error: volume zone: give nearAtoms' }
    if (args.newMap === 'true') return unsupported('Error: volume zone: newMap true is not supported (CueMol does not cut out a new map)')
    if (args.invert === 'true') return unsupported('Error: volume zone: invert is not supported')
    const found = mapsOf(ctx, cc.sceneId, args.volumes)
    if (!found.ok) return found
    return zoneMaps(ctx, cc, 'volume zone', found.maps.map((m) => m.obj), args.nearAtoms, args.range)
  },
})

/**
 * Draw only the part of maps near some atoms: each map renderer's molecule
 * boundary (`bndry_molname`, `bndry_sel`, `bndry_rng`), which is one
 * molecule's atoms. `volume zone` and `surface zone` on a map.
 */
export async function zoneMaps(ctx: WorkerContext, cc: CmdContext, cmd: string, maps: readonly NumberedObject[], nearSpec: string, range: string): Promise<CmdOutcome> {
  const near = targetsOf(ctx, cc.sceneId, nearSpec)
  if (!near.ok) return near
  if (near.targets.length === 0) return { ok: false, error: `Error: ${cmd}: no atoms specified` }
  if (near.targets.length > 1) {
    return { ok: false, error: `Error: ${cmd}: the atoms must be in one model (a CueMol map boundary is one molecule's atoms)` }
  }
  // The boundary names its molecule; C++ takes the molecule of that name,
  // passing over a map of the same name (`Scene::getObjectByNameAs`).
  const t = near.targets[0]
  for (const m of maps) {
    for (const r of mapRenderers(ctx, cc.sceneId, m.uid)) {
      for (const [prop, value] of [['bndry_molname', t.obj.name], ['bndry_sel', t.sel], ['bndry_rng', range]] as const) {
        const res = await setProp(ctx, cc, r.id, prop, value)
        if (!res.ok) return res
      }
    }
  }
  return { ok: true }
}

/** Draw the whole of maps again after a zone (`volume unzone`, `surface unzone` on a map). */
export async function unzoneMaps(ctx: WorkerContext, cc: CmdContext, maps: readonly NumberedObject[]): Promise<CmdOutcome> {
  for (const m of maps) {
    for (const r of mapRenderers(ctx, cc.sceneId, m.uid)) {
      // The boundary is off only with no molecule name (an empty selection is every atom).
      for (const [prop, value] of [['bndry_molname', ''], ['region_mode', 'full']] as const) {
        const res = await setProp(ctx, cc, r.id, prop, value)
        if (!res.ok) return res
      }
    }
  }
  return { ok: true }
}

/** The isosurface renderers of a map object: the ones that can be coloured by nearby atoms. */
export function mapSurfaceRenderers(ctx: WorkerContext, sceneId: number, objUid: number): number[] {
  return mapRenderers(ctx, sceneId, objUid).filter((r) => r.type === 'isosurf').map((r) => r.id)
}

/**
 * Colour the contours of maps and set their opacity (`color` on a map,
 * ChimeraX's `_set_model_colors` on a volume's surfaces): each contour
 * renderer, mesh or surface, through `set_map_contour`. A null leaves that
 * one as it is.
 */
export async function colorMaps(ctx: WorkerContext, cc: CmdContext, maps: readonly NumberedObject[], color: string | null, alpha: number | null): Promise<CmdOutcome> {
  for (const m of maps) {
    for (const r of mapRenderers(ctx, cc.sceneId, m.uid)) {
      const res = await runOp(ctx, cc, 'set_map_contour', { rendId: r.id, color, alpha })
      if (!res.ok) return res
    }
  }
  return { ok: true }
}

/** ChimeraX's `surface dust` metrics, as typed (`dust.py` `metrics`). */
export const DUST_METRICS = ['size', 'area', 'volume', 'size rank', 'area rank', 'volume rank'] as const

/** The metrics a mesh has: its pieces are lines, with a size but no area or volume. */
const MESH_DUST_METRICS: ReadonlySet<string> = new Set(['size', 'size rank'])

/** Whether a map renderer type hides dust under `metric` (`gpu_mapmesh` has no `dust_*`). */
function takesDust(type: string, metric: string): boolean {
  return type === 'isosurf' || (type === 'contour' && MESH_DUST_METRICS.has(metric))
}

/**
 * The renderers of maps that carry `dust_size` / `dust_metric` and take
 * `metric`: the isosurface, and the contour mesh for the metrics by size.
 */
export function dustRenderersOf(ctx: WorkerContext, sceneId: number, maps: readonly NumberedObject[], metric = 'size'): number[] {
  return maps.flatMap((m) => mapRenderers(ctx, sceneId, m.uid).filter((r) => takesDust(r.type, metric)).map((r) => r.id))
}

/** Why some of a map's dust under `metric` is not hidden, or null when all its renderers take it. */
export function dustRefusal(ctx: WorkerContext, sceneId: number, map: NumberedObject, metric = 'size'): string | null {
  const rends = mapRenderers(ctx, sceneId, map.uid)
  if (rends.length === 0) return `#${map.model} is not a map surface`
  if (rends.every((r) => takesDust(r.type, metric))) return null
  if (rends.some((r) => r.type === 'contour' && !takesDust(r.type, metric))) {
    return `#${map.model} is drawn as a mesh, whose pieces have no area or volume (metric size or "size rank" hides its dust)`
  }
  return `#${map.model} is drawn by the GPU mesh, which hides no dust (volume #${map.model} style mesh or surface draws it with a renderer that does)`
}

/** Hide the dust of map renderers (`dustRenderersOf`): `metric` as ChimeraX spells it ("size rank" -> `size_rank`). */
export async function setMapDust(ctx: WorkerContext, cc: CmdContext, rendIds: readonly number[], size: string, metric: string): Promise<CmdOutcome> {
  for (const id of rendIds) {
    for (const [prop, value] of [['dust_metric', metric.replace(' ', '_')], ['dust_size', size]] as const) {
      const res = await setProp(ctx, cc, id, prop, value)
      if (!res.ok) return res
    }
  }
  return { ok: true }
}

/** Show the dust again: both props back to their defaults (not stored in the scene). */
export async function resetMapDust(ctx: WorkerContext, cc: CmdContext, rendIds: readonly number[]): Promise<CmdOutcome> {
  for (const id of rendIds) {
    for (const prop of ['dust_size', 'dust_metric']) {
      const res = await runOp(ctx, cc, 'reset_prop', { path: `#${id}.${prop}` })
      if (!res.ok) return res
    }
  }
  return { ok: true }
}

/** The map objects among an object specification's objects (those with map renderers). */
export function mapObjectsOf(ctx: WorkerContext, sceneId: number, spec: string): NumberedObject[] {
  const found = objectsOf(ctx, sceneId, spec)
  return found.ok ? found.objs.filter((o) => mapRenderers(ctx, sceneId, o.uid).length > 0) : []
}

/** `volume unzone [maps]`: the whole map again. */
const volumeUnzone = chxCommand({
  words: ['volume', 'unzone'],
  args: [{ name: 'volumes', type: SpecArg, role: 'optional' }],
  mutates: true,
  summary: 'Draw the whole of maps again after volume zone.',
  async run(ctx, args, cc): Promise<CmdOutcome> {
    const found = mapsOf(ctx, cc.sceneId, args.volumes)
    if (!found.ok) return found
    return unzoneMaps(ctx, cc, found.maps.map((m) => m.obj))
  },
})

/** Keywords of `volume gaussian` / `volume sharpen` that only matter for the new map ChimeraX makes. */
const FILTER_IGNORED = ['step', 'subregion', 'valueType', 'modelId']

/**
 * CueMol's B-factor for ChimeraX's `volume gaussian` / `volume sharpen`
 * arguments (`vopcommand.py` `volume_gaussian`). `sharpen` negates a
 * `bfactor` and inverts an `sDev`; `invert` flips the result again. ChimeraX
 * turns `bfactor B` into sdev = sqrt(|B| / (3 * 8 pi^2)), so it is |B| / 3
 * as a crystallographic B.
 */
export function chimeraxFilterBfactor(sharpen: boolean, sDev: string, bfactor: string, invert: boolean): number | null {
  let b: number
  let negative = sharpen !== invert
  if (bfactor !== '') {
    const v = Number(bfactor)
    if (!Number.isFinite(v)) return null
    if (v < 0) negative = !negative
    b = Math.abs(v) / 3
  } else {
    const v = sDev === '' ? 1 : Number(sDev)
    if (!Number.isFinite(v) || v <= 0) return null
    b = 8 * Math.PI * Math.PI * v * v
  }
  return negative ? -b : b
}

/** `volume gaussian` (blur) or `volume sharpen`, on the maps themselves. */
function filterCommand(op: 'gaussian' | 'sharpen'): ChxCommand {
  return chxCommand({
    words: ['volume', op],
    args: [
      { name: 'volumes', type: SpecArg, role: 'required' },
      { name: 'sDev', type: StringArg, role: 'keyword' },
      { name: 'bfactor', type: StringArg, role: 'keyword' },
      { name: 'invert', type: BoolArg, role: 'keyword' },
      ...FILTER_IGNORED.map((name) => ({ name, type: StringArg, role: 'keyword' as const, ignored: true })),
    ],
    mutates: true,
    summary: op === 'gaussian'
      ? 'Blur maps with a Gaussian (the map itself is filtered; no new map is made).'
      : 'Sharpen maps by a B-factor (the map itself is filtered; no new map is made).',
    async run(ctx, args, cc): Promise<CmdOutcome> {
      warnIgnored(cc, `volume ${op}`, args, FILTER_IGNORED)
      const bfactor = chimeraxFilterBfactor(op === 'sharpen', args.sDev, args.bfactor, args.invert === 'true')
      if (bfactor === null) return { ok: false, error: `Error: volume ${op}: sDev must be positive and bfactor a number` }
      const found = mapsOf(ctx, cc.sceneId, args.volumes)
      if (!found.ok) return found
      for (const m of found.maps) {
        const res = await runOp(ctx, cc, 'set_map_filter', { objId: m.obj.uid, bfactor })
        if (!res.ok) return res
      }
      return { ok: true }
    },
  })
}

/** ChimeraX's map operations (`map_filter`), which make new maps: refused. */
const MAP_OPERATIONS = [
  'add', 'subtract', 'multiply', 'scale', 'laplacian', 'median', 'bin', 'box', 'cover',
  'flatten', 'flip', 'zflip', 'fourier', 'maximum', 'minimum', 'morph', 'new', 'octant', 'permute', 'resample',
  'threshold', 'tile', 'unbend', 'copy', 'mask', 'onesmask', 'falloff', 'splitbyzone',
]

function refusedOperation(op: string): ChxCommand {
  return chxCommand({
    words: ['volume', op],
    args: [{ name: 'rest', type: RestOfLine, role: 'optional' }],
    mutates: false,
    summary: `Not supported: makes a new map (${op}).`,
    run: () => unsupported(`Error: volume ${op} is not supported (map operations that make a new map are not available)`),
  })
}

export const MAP_COMMANDS: Record<string, ChxCommand> = {
  volume,
  volumeZone,
  volumeUnzone,
  volumeGaussian: filterCommand('gaussian'),
  volumeSharpen: filterCommand('sharpen'),
  ...Object.fromEntries(MAP_OPERATIONS.map((op) => [`volume_${op}`, refusedOperation(op)])),
}

/** The map operation commands, in registration order. */
export const MAP_OPERATION_COMMANDS: readonly ChxCommand[] = MAP_OPERATIONS.map((op) => MAP_COMMANDS[`volume_${op}`])

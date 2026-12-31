/**
 * @file plugins/chimerax-console/worker/commands/reprCommands.ts
 * @description `surface` (with `hidePatches` / `close` / `dust` / `undust` /
 * `zone` / `unzone` / `cap`, `~surface`),
 * `transparency`, and `label` (with `delete`, `~label`).
 *
 * Surfaces are the per-chain `dsurface` renderers of `surface.ts`.
 *
 * Transparency is a renderer's `alpha` in CueMol, one value for everything
 * the renderer draws, where ChimeraX has one per atom: so it is set for
 * whole molecules only, and a specification that picks part of one is
 * refused rather than made to cover more than it says.
 *
 * Labels are name labels on two renderers per molecule,
 * `chx:label:residues` and `chx:label:atoms`. A residue label is put on one
 * atom of the residue (CA, else C4', else its first atom), as CueMol labels
 * atoms only.
 */

import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { getSceneOrNull } from '@renderer/worker/server/plugin-api/scene'
import type { CmdContext, CmdOutcome } from '@plugins/console/worker/dialect-api'
import { mapRadii, putRadii, readRadii, rowsWithAtoms, tidyRadius } from '@plugins/console/worker/dialect-api'
import type { RadiusRow, RunOp } from '@plugins/console/worker/dialect-api'
import { BoolArg, ColorArg, EnumOf, FloatArg, IntArg, ListOf, SpecArg, StringArg } from '../cli/argTypes'
import { chxCommand } from '../cli/command'
import type { ChxCommand } from '../cli/command'
import { splitColorArg } from '../colors'
import { pixelSize, readCamera } from '../camera'
import { atomRenderers, cartoonRenderers, ensureOwned, ownedOn } from '../display'
import { ensurePaint } from '../paint'
import { forEachAtom, targetsOf, wholeMapsOf } from '../targets'
import { runOp } from '../runOp'
import { isMolecule, numberedObjects } from '../models'
import type { Target } from '../targets'
import { closeSurfaces, encloseSurface, hideSurfaces, showSurfaces, surfacesOn, unzoneSurfaces, zoneSurfaces } from '../surface'
import { unsupported, warnIgnored } from './warn'
import { DUST_METRICS, dustRefusal, dustRenderersOf, mapObjectsOf, resetMapDust, setMapDust, unzoneMaps, zoneMaps } from './mapCommands'

// --- surface ---

/** Paint `sel` with `hex` first in each of `ids`' paint tables. */
async function paint(ctx: WorkerContext, cc: CmdContext, ids: readonly number[], sel: string, hex: string): Promise<CmdOutcome> {
  for (const id of ids) {
    const painted = await ensurePaint(ctx, cc, id)
    if (!painted.ok) return painted
    const res = await runOp(ctx, cc, 'add_paint_at', { nodeId: id, nodeType: 'renderer', selection: sel, color: hex, at: 1 })
    if (!res.ok) return res
  }
  return { ok: true }
}

/** Set one renderer property on each of `ids`. */
async function setEach(ctx: WorkerContext, cc: CmdContext, ids: readonly number[], prop: string, value: string): Promise<CmdOutcome> {
  for (const id of ids) {
    const res = await runOp(ctx, cc, 'set_node_prop', { nodeType: 'renderer', nodeId: id, prop, value })
    if (!res.ok) return res
  }
  return { ok: true }
}

/** The alpha a ChimeraX transparency percentage means. */
export function alphaOf(percent: number): string {
  return String(Math.min(1, Math.max(0, 1 - percent / 100)))
}

const SURFACE_IGNORED = ['include', 'gridSpacing', 'resolution', 'level', 'visiblePatches', 'sharpBoundaries', 'nthread', 'replace', 'update']

const surface = chxCommand({
  words: ['surface'],
  args: [
    { name: 'atoms', type: SpecArg, role: 'optional' },
    { name: 'enclose', type: SpecArg, role: 'keyword' },
    { name: 'probeRadius', type: FloatArg, role: 'keyword' },
    { name: 'color', type: ColorArg, role: 'keyword' },
    { name: 'transparency', type: FloatArg, role: 'keyword' },
    ...SURFACE_IGNORED.map((name) => ({ name, type: StringArg, role: 'keyword' as const, ignored: true })),
  ],
  mutates: true,
  summary: 'Show the molecular surface of each chain (or one around the atoms given with enclose).',
  async run(ctx, args, cc) {
    warnIgnored(cc, 'surface', args, SURFACE_IGNORED)
    const enclose = args.enclose !== ''
    const found = targetsOf(ctx, cc.sceneId, enclose ? args.enclose : args.atoms)
    if (!found.ok) return found
    for (const t of found.targets) {
      const shown = enclose ? await encloseSurface(ctx, cc, t) : await showSurfaces(ctx, cc, t)
      if (!shown.ok) return shown
      if (args.probeRadius !== '') {
        const r = await setEach(ctx, cc, shown.ids, 'proberad', args.probeRadius)
        if (!r.ok) return r
      }
      if (args.color !== '') {
        const r = await paint(ctx, cc, shown.ids, t.sel, splitColorArg(args.color).hex)
        if (!r.ok) return r
      }
      if (args.transparency !== '') {
        const r = await setEach(ctx, cc, shown.ids, 'alpha', alphaOf(Number(args.transparency)))
        if (!r.ok) return r
      }
    }
    return { ok: true }
  },
})

/** `surface hidePatches` / `~surface`: hide the patches of the atoms given. */
function hidePatchesCommand(words: string[]): ChxCommand {
  return chxCommand({
    words,
    args: [{ name: 'atoms', type: SpecArg, role: 'optional' }],
    mutates: true,
    summary: 'Hide the surface patches of atoms.',
    async run(ctx, args, cc) {
      const found = targetsOf(ctx, cc.sceneId, args.atoms)
      if (!found.ok) return found
      for (const t of found.targets) {
        const r = await hideSurfaces(ctx, cc, t)
        if (!r.ok) return r
      }
      return { ok: true }
    },
  })
}

const surfaceClose = chxCommand({
  words: ['surface', 'close'],
  args: [{ name: 'atoms', type: SpecArg, role: 'optional' }],
  mutates: true,
  summary: 'Delete the surfaces of the chains the atoms are in.',
  async run(ctx, args, cc) {
    const found = targetsOf(ctx, cc.sceneId, args.atoms)
    if (!found.ok) return found
    for (const t of found.targets) {
      const r = await closeSurfaces(ctx, cc, t)
      if (!r.ok) return r
    }
    return { ok: true }
  },
})

/**
 * The surfaces `surface dust` / `undust` reach: the isosurface and contour
 * mesh renderers of the maps the specification names as whole models, and a
 * reason for each surface it names that has no dust to hide under `metric`
 * (a mesh measured by area or volume, a molecular surface, a surface object).
 */
function dustTargets(ctx: WorkerContext, sceneId: number, spec: string, metric: string): { ok: true; rends: number[]; refused: string[] } | { ok: false; error: string; unsupported?: true } {
  const maps = wholeMapsOf(ctx, sceneId, spec)
  const rends = dustRenderersOf(ctx, sceneId, maps, metric)
  const refused: string[] = []
  for (const m of maps) {
    const why = dustRefusal(ctx, sceneId, m, metric)
    if (why !== null) refused.push(why)
  }
  const found = targetsOf(ctx, sceneId, spec)
  if (!found.ok) {
    if (rends.length === 0 && refused.length === 0) return found
  } else {
    for (const t of found.targets) {
      if (surfacesOn(ctx, sceneId, t.obj.uid).length > 0) {
        refused.push(`#${t.obj.model} has molecular surfaces, which are not split into dust pieces (maps only)`)
      }
    }
  }
  return { ok: true, rends, refused }
}

/**
 * Act on the renderers of `dustTargets`: the surfaces it refuses are
 * warned about when some were acted on, and refused (the script runs on)
 * when none were; nothing named at all is an error.
 */
async function forDustTargets(
  ctx: WorkerContext,
  cc: CmdContext,
  cmd: string,
  spec: string,
  metric: string,
  act: (rends: number[]) => Promise<CmdOutcome>,
): Promise<CmdOutcome> {
  const found = dustTargets(ctx, cc.sceneId, spec, metric)
  if (!found.ok) return found
  if (found.rends.length === 0) {
    if (found.refused.length > 0) return unsupported(`Error: ${cmd}: ${found.refused.join('; ')}`)
    return { ok: false, error: `Error: ${cmd}: no surfaces specified` }
  }
  for (const why of found.refused) cc.warn(`${cmd}: ${why}; skipped`)
  return act(found.rends)
}

/**
 * `surface dust [surfaces] [size s] [metric m] [update b]`: hide the small
 * connected pieces of map surfaces and meshes (the map renderer's `dust_size`
 * / `dust_metric`, which C++ applies again whenever the surface is rebuilt).
 * A mesh takes the metrics by size only.
 */
const surfaceDust = chxCommand({
  words: ['surface', 'dust'],
  args: [
    { name: 'surfaces', type: SpecArg, role: 'optional' },
    { name: 'size', type: FloatArg, role: 'keyword', default: '5' },
    { name: 'metric', type: EnumOf(DUST_METRICS), role: 'keyword', default: 'size' },
    { name: 'update', type: BoolArg, role: 'keyword' },
  ],
  mutates: true,
  summary: 'Hide the small connected pieces of map surfaces.',
  async run(ctx, args, cc) {
    if (args.update === 'false') cc.warn('surface dust: CueMol always hides the dust again when the surface changes; update false ignored')
    return forDustTargets(ctx, cc, 'surface dust', args.surfaces, args.metric, (rends) => setMapDust(ctx, cc, rends, args.size, args.metric))
  },
})

/**
 * `surface cap true|false [offset d] [subdivision s] [mesh true|false]`:
 * close the surfaces where the front clipping plane cuts them. ChimeraX has one
 * setting for every surface, as CueMol has the scene's `clip_cap`; how each
 * surface paints its cap stays its own `clip_cap_mode`. CueMol draws the cap on
 * the plane itself (no `offset`), takes the colour grid from each renderer's
 * `clip_cap_grid` (no `subdivision`) and caps no mesh.
 */
const surfaceCap = chxCommand({
  words: ['surface', 'cap'],
  args: [
    { name: 'enable', type: BoolArg, role: 'required' },
    { name: 'offset', type: FloatArg, role: 'keyword' },
    { name: 'subdivision', type: FloatArg, role: 'keyword' },
    { name: 'mesh', type: BoolArg, role: 'keyword' },
  ],
  mutates: true,
  summary: 'Close the surfaces where the front clipping plane cuts them.',
  async run(ctx, args, cc) {
    if (args.offset !== '') cc.warn('surface cap: CueMol draws the cap on the clipping plane itself; offset ignored')
    if (args.subdivision !== '') cc.warn('surface cap: the colour grid of a cap is each surface\'s clip_cap_grid; subdivision ignored')
    if (args.mesh === 'true') cc.warn('surface cap: CueMol caps no mesh; mesh true ignored')
    return runOp(ctx, cc, 'set_node_prop', { nodeType: 'scene', prop: 'clip_cap', value: args.enable })
  },
})

/** `surface undust [surfaces]`: show the pieces `surface dust` hid. */
const surfaceUndust = chxCommand({
  words: ['surface', 'undust'],
  args: [{ name: 'surfaces', type: SpecArg, role: 'optional' }],
  mutates: true,
  summary: 'Show the pieces surface dust hid.',
  async run(ctx, args, cc) {
    return forDustTargets(ctx, cc, 'surface undust', args.surfaces, 'size', (rends) => resetMapDust(ctx, cc, rends))
  },
})

/**
 * `surface zone <surfaces> nearAtoms <atoms> [distance d] [maxComponents n]`:
 * show only the surface patches near the atoms. On a map surface the zone
 * replaces the dust (ChimeraX's zone mask does), and `maxComponents n` keeps
 * the n largest pieces left, which is the map renderer's dust by `size_rank`
 * (ChimeraX's `show_only_largest_blobs`). A molecular surface (and the GPU
 * mesh of a map) has no pieces: there `maxComponents` is warned about and the
 * zone by distance is still applied.
 */
const surfaceZone = chxCommand({
  words: ['surface', 'zone'],
  args: [
    { name: 'surfaces', type: SpecArg, role: 'required' },
    { name: 'nearAtoms', type: SpecArg, role: 'keyword' },
    { name: 'distance', type: FloatArg, role: 'keyword', default: '2' },
    { name: 'maxComponents', type: IntArg, role: 'keyword' },
    { name: 'bondPointSpacing', type: StringArg, role: 'keyword', ignored: true },
    { name: 'update', type: StringArg, role: 'keyword', ignored: true },
  ],
  mutates: true,
  summary: 'Show only the surface patches near some atoms.',
  async run(ctx, args, cc) {
    warnIgnored(cc, 'surface zone', args, ['bondPointSpacing', 'update'])
    if (args.nearAtoms === '') return { ok: false, error: 'Error: surface zone: give nearAtoms' }
    // A map's surface: the map renderer's boundary, as `volume zone`.
    const maps = mapObjectsOf(ctx, cc.sceneId, args.surfaces)
    let piecesMissed = false
    if (maps.length > 0) {
      const zoned = await zoneMaps(ctx, cc, 'surface zone', maps, args.nearAtoms, args.distance)
      if (!zoned.ok) return zoned
      const rends = dustRenderersOf(ctx, cc.sceneId, maps, 'size rank')
      const dusted = args.maxComponents !== ''
        ? await setMapDust(ctx, cc, rends, args.maxComponents, 'size rank')
        : await resetMapDust(ctx, cc, rends)
      if (!dusted.ok) return dusted
      piecesMissed = maps.some((m) => dustRefusal(ctx, cc.sceneId, m, 'size rank') !== null)
    }
    const near = targetsOf(ctx, cc.sceneId, args.nearAtoms)
    if (!near.ok) return near
    if (near.targets.length === 0) return { ok: false, error: 'Error: surface zone: no atoms specified' }
    const found = targetsOf(ctx, cc.sceneId, args.surfaces)
    if (!found.ok) return found
    let surfaces = maps.length
    for (const t of found.targets) {
      const own = surfacesOn(ctx, cc.sceneId, t.obj.uid).length
      if (own === 0) continue
      surfaces += own
      piecesMissed = true
      const r = await zoneSurfaces(ctx, cc, t, near.targets, Number(args.distance))
      if (!r.ok) return r
    }
    if (surfaces === 0) return { ok: false, error: 'Error: surface zone: no surfaces specified' }
    if (args.maxComponents !== '' && piecesMissed) {
      cc.warn('surface zone: maxComponents works on maps only (molecular surfaces keep their small separate patches)')
    }
    return { ok: true }
  },
})

/** `surface unzone <surfaces>`: the whole surface again, with no `maxComponents` cut on a map surface. */
const surfaceUnzone = chxCommand({
  words: ['surface', 'unzone'],
  args: [{ name: 'surfaces', type: SpecArg, role: 'required' }],
  mutates: true,
  summary: 'Show the whole of surfaces again after surface zone.',
  async run(ctx, args, cc) {
    const found = targetsOf(ctx, cc.sceneId, args.surfaces)
    if (!found.ok) return found
    for (const t of found.targets) {
      const r = await unzoneSurfaces(ctx, cc, t)
      if (!r.ok) return r
    }
    const maps = mapObjectsOf(ctx, cc.sceneId, args.surfaces)
    const dust = await resetMapDust(ctx, cc, dustRenderersOf(ctx, cc.sceneId, maps))
    if (!dust.ok) return dust
    return unzoneMaps(ctx, cc, maps)
  },
})

// --- transparency ---

/** What `transparency` can act on, as target letters (`transparency.py`). */
const WHAT_LETTERS: Readonly<Record<string, string>> = {
  all: 'acs', atoms: 'a', bonds: 'a', cartoons: 'c', ribbons: 'c', surfaces: 's',
}

/** The console renderers target letters name on a molecule (a, b atoms; c, r cartoons; s surfaces). */
export function transparencyRenderers(ctx: WorkerContext, sceneId: number, ids: Map<string, number>, objUid: number, target: string): number[] {
  const out: number[] = []
  if (/[ab]/.test(target)) {
    const r = atomRenderers(ids)
    out.push(r.stick, r.ball, r.sphere)
  }
  if (/[cr]/.test(target)) out.push(...cartoonRenderers(ids).map((c) => c.id))
  if (/s/.test(target)) out.push(...surfacesOn(ctx, sceneId, objUid).map((s) => s.id))
  return out.filter((id) => id !== undefined)
}

const transparency = chxCommand({
  words: ['transparency'],
  args: [
    { name: 'objects', type: SpecArg, role: 'optional' },
    { name: 'percent', type: FloatArg, role: 'optional' },
    { name: 'what', type: ListOf(EnumOf(Object.keys(WHAT_LETTERS))), role: 'optional' },
    { name: 'target', type: StringArg, role: 'keyword' },
  ],
  mutates: true,
  summary: 'Make surfaces (or atoms, cartoons) of whole models transparent, 0-100 percent.',
  async run(ctx, args, cc) {
    if (args.percent === '') return { ok: false, error: 'Error: transparency: give a percentage (0-100)' }
    const fromWhat = args.what === '' ? '' : args.what.split(',').map((w) => WHAT_LETTERS[w]).join('')
    const target = args.target !== '' ? args.target : fromWhat !== '' ? fromWhat : 's'
    const bad = [...target].find((ch) => !'abcrs'.includes(ch))
    if (bad !== undefined) return unsupported(`Error: transparency: target "${bad}" is not supported (a b c r s)`)
    const found = targetsOf(ctx, cc.sceneId, args.objects)
    if (!found.ok) return found
    const part = found.targets.find((t) => t.sel !== '*')
    if (part) {
      return {
        ok: false,
        error: `Error: transparency: "${args.objects}" is part of #${part.obj.model}; CueMol sets transparency per representation, so give whole models`,
      }
    }
    const alpha = alphaOf(Number(args.percent))
    for (const t of found.targets) {
      const owned = /[abcr]/.test(target) ? await ensureOwned(ctx, cc, t.obj) : { ok: true as const, ids: ownedOn(ctx, cc.sceneId, t.obj.uid) }
      if (!owned.ok) return owned
      const r = await setEach(ctx, cc, transparencyRenderers(ctx, cc.sceneId, owned.ids, t.obj.uid, target), 'alpha', alpha)
      if (!r.ok) return r
    }
    return { ok: true }
  },
})

// --- label ---

const LABEL_RENDERERS = { residues: 'chx:label:residues', atoms: 'chx:label:atoms' } as const
type LabelKind = keyof typeof LABEL_RENDERERS

/** The label format fields ChimeraX attributes map to, by label kind. */
const LABEL_FIELDS: Readonly<Record<LabelKind, Readonly<Record<string, string>>>> = {
  residues: { name: '{resn}', number: '{resi}', chain_id: '{chain}' },
  // A real attribute is written to 3 significant digits, as ChimeraX's `"%.3g" % value`.
  atoms: { name: '{name}', element: '{elem}', bfactor: '{bfac:.3g}', occupancy: '{occ:.3g}', alt_loc: '{alt}' },
}

const DEFAULT_FORMAT: Readonly<Record<LabelKind, string>> = { residues: '{resn} {resi}', atoms: '{name}' }

/** One atom per residue that a residue label hangs on: CA, else C4', else the residue's first atom. */
export function residueAnchors(atoms: Iterable<{ id: number; name: string; chainName: string; residIndex: string }>): number[] {
  const pick = new Map<string, { id: number; rank: number }>()
  for (const a of atoms) {
    const key = `${a.chainName}:${a.residIndex}`
    const rank = a.name === 'CA' ? 0 : a.name === "C4'" ? 1 : 2
    const cur = pick.get(key)
    if (!cur || rank < cur.rank) pick.set(key, { id: a.id, rank })
  }
  return [...pick.values()].map((p) => p.id)
}

/** The atoms a label of `kind` goes on in a target, as a selection; null for none. */
function labelSel(ctx: WorkerContext, sceneId: number, t: Target, kind: LabelKind): string | null {
  if (kind === 'atoms') return t.sel
  const atoms: { id: number; name: string; chainName: string; residIndex: string }[] = []
  // An atom named (`/A:10@CB`) labels its residue, as in ChimeraX: widen to whole residues first.
  const residues = t.sel === '*' ? '*' : `byres (${t.sel})`
  forEachAtom(ctx, sceneId, t.obj.uid, residues, (a) => {
    atoms.push({ id: a.id, name: a.name, chainName: a.chainName, residIndex: a.residIndex })
  })
  const ids = residueAnchors(atoms)
  return ids.length === 0 ? null : `aid ${ids.join(',')}`
}

/** A label format: literal text (braces escaped), an attribute, or the default. */
function formatOf(kind: LabelKind, text: string, attribute: string): { ok: true; format: string } | { ok: false; error: string } {
  if (text !== '') return { ok: true, format: text.replace(/[{}]/g, (b) => b + b) }
  if (attribute === '') return { ok: true, format: DEFAULT_FORMAT[kind] }
  const field = LABEL_FIELDS[kind][attribute]
  if (field === undefined) {
    return unsupported(`Error: label: ${kind} attribute "${attribute}" is not supported (${Object.keys(LABEL_FIELDS[kind]).join(', ')})`)
  }
  return { ok: true, format: field }
}

const LABEL_IGNORED = ['bgColor', 'offset']

/**
 * The label font size (CueMol's pixels) for a ChimeraX label height
 * (Angstrom), at the view's current zoom: the height in pixels at the view
 * centre, times the ratio of a font size to the text height it draws.
 * CueMol draws labels in pixels, so the height is not kept when zooming.
 */
// Measured against ChimeraX (1crn, `label height 1.0`): a font size of the
// height in pixels draws the text about 0.8 of ChimeraX's.
const FONT_PER_HEIGHT = 1.25

function fontSizeFor(ctx: WorkerContext, cc: CmdContext, height: number): string | null {
  const cam = readCamera(ctx, cc.viewId)
  if (!cam) return null
  const px = pixelSize(cam)
  return px > 0 ? String(Math.max(1, Math.round((height / px) * FONT_PER_HEIGHT))) : null
}

/** The atom ids a label renderer has labels on (`getLabelAtomIDsJSON`). */
function labelledAtoms(ctx: WorkerContext, sceneId: number, rendId: number): number[] {
  const rend = getSceneOrNull(ctx, sceneId)?.getRenderer(rendId) as unknown as { getLabelAtomIDsJSON?: () => string } | null
  try {
    const ids = JSON.parse(rend?.getLabelAtomIDsJSON?.() ?? '[]') as unknown
    return Array.isArray(ids) ? ids.filter((x): x is number => typeof x === 'number') : []
  } catch {
    return []
  }
}

/** The look `label` sets on a label renderer: colour, size (or height), font, on top. */
function labelProps(ctx: WorkerContext, cc: CmdContext, args: Record<string, string>): [string, string][] {
  const props: [string, string][] = []
  if (args.color !== '') props.push(['color', splitColorArg(args.color).hex])
  if (args.size !== '') props.push(['font_size', args.size])
  if (args.height !== '' && args.size === '') {
    const size = fontSizeFor(ctx, cc, Number(args.height))
    if (size !== null) {
      props.push(['font_size', size])
      cc.warn('label: height is approximated by a font size at the current zoom (CueMol draws labels in pixels, so it does not follow zooming)')
    }
  }
  if (args.font !== '') props.push(['font_name', args.font])
  if (args.onTop !== '') props.push(['label_on_top', args.onTop])
  return props
}

/**
 * `label` with no atoms: no label is made (ChimeraX `label3d.py` changes
 * only the labels there are, and asks for atoms when there are none). The
 * look is set on the label renderers there are; a text or an attribute is
 * written into each existing label's own format (each label keeps one,
 * which wins over the renderer's), so the labels show it.
 */
async function relabelExisting(ctx: WorkerContext, cc: CmdContext, args: Record<string, string>, kinds: readonly LabelKind[]): Promise<CmdOutcome> {
  let found = 0
  for (const obj of numberedObjects(ctx, cc.sceneId).filter(isMolecule)) {
    const owned = ownedOn(ctx, cc.sceneId, obj.uid)
    for (const kind of kinds) {
      const id = owned.get(LABEL_RENDERERS[kind])
      if (id === undefined) continue
      const ids = labelledAtoms(ctx, cc.sceneId, id)
      if (ids.length === 0) continue
      found++
      if (args.text !== '' || args.attribute !== '') {
        const fmt = formatOf(kind, args.text, args.attribute)
        if (!fmt.ok) return fmt
        const res = await runOp(ctx, cc, 'set_atom_labels', { objId: obj.uid, selection: `aid ${ids.join(',')}`, format: fmt.format, rendererName: LABEL_RENDERERS[kind] })
        if (!res.ok) return res
      }
      for (const [prop, value] of labelProps(ctx, cc, args)) {
        const r = await setEach(ctx, cc, [id], prop, value)
        if (!r.ok) return r
      }
    }
  }
  if (found === 0) return { ok: false, error: 'Error: label: label command requires an atom specifier to create labels' }
  return { ok: true }
}
const LABEL_KINDS = ['atoms', 'residues', 'pseudobonds', 'bonds', 'models']

/** The label kind an argument names; residues when none. */
function kindOf(otype: string): { ok: true; kinds: LabelKind[] } | { ok: false; error: string } {
  if (otype === '') return { ok: true, kinds: ['residues'] }
  if (otype === 'atoms' || otype === 'residues') return { ok: true, kinds: [otype] }
  return unsupported(`Error: label: ${otype} labels are not supported`)
}

const label = chxCommand({
  words: ['label'],
  args: [
    { name: 'objects', type: SpecArg, role: 'optional' },
    { name: 'otype', type: EnumOf(LABEL_KINDS), role: 'optional' },
    { name: 'text', type: StringArg, role: 'keyword' },
    { name: 'attribute', type: StringArg, role: 'keyword' },
    { name: 'color', type: ColorArg, role: 'keyword' },
    { name: 'size', type: FloatArg, role: 'keyword' },
    { name: 'onTop', type: BoolArg, role: 'keyword' },
    { name: 'height', type: FloatArg, role: 'keyword' },
    { name: 'font', type: StringArg, role: 'keyword' },
    ...LABEL_IGNORED.map((name) => ({ name, type: StringArg, role: 'keyword' as const, ignored: true })),
  ],
  mutates: true,
  summary: 'Label residues (or atoms) with their name and number, a text, or an attribute.',
  async run(ctx, args, cc) {
    warnIgnored(cc, 'label', args, LABEL_IGNORED)
    const kinds = kindOf(args.otype)
    if (!kinds.ok) return kinds
    if (args.objects.trim() === '') return relabelExisting(ctx, cc, args, args.otype === '' ? ['residues', 'atoms'] : kinds.kinds)
    const kind = kinds.kinds[0]
    const fmt = formatOf(kind, args.text, args.attribute)
    if (!fmt.ok) return fmt
    const found = targetsOf(ctx, cc.sceneId, args.objects)
    if (!found.ok) return found
    for (const t of found.targets) {
      const sel = labelSel(ctx, cc.sceneId, t, kind)
      if (sel === null) continue
      const res = await runOp(ctx, cc, 'set_atom_labels', { objId: t.obj.uid, selection: sel, format: fmt.format, rendererName: LABEL_RENDERERS[kind] })
      if (!res.ok) return res
      const id = ownedOn(ctx, cc.sceneId, t.obj.uid).get(LABEL_RENDERERS[kind])
      if (id === undefined) continue
      for (const [prop, value] of labelProps(ctx, cc, args)) {
        const r = await setEach(ctx, cc, [id], prop, value)
        if (!r.ok) return r
      }
    }
    return { ok: true }
  },
})

/** `label delete` / `~label`: take labels off; both kinds when no kind is named. */
function labelDeleteCommand(words: string[]): ChxCommand {
  return chxCommand({
    words,
    args: [
      { name: 'objects', type: SpecArg, role: 'optional' },
      { name: 'otype', type: EnumOf(LABEL_KINDS), role: 'optional' },
    ],
    mutates: true,
    summary: 'Delete residue and atom labels.',
    async run(ctx, args, cc) {
      const kinds: LabelKind[] = args.otype === '' ? ['residues', 'atoms'] : []
      if (args.otype !== '') {
        const k = kindOf(args.otype)
        if (!k.ok) return k
        kinds.push(...k.kinds)
      }
      const found = targetsOf(ctx, cc.sceneId, args.objects)
      if (!found.ok) return found
      for (const t of found.targets) {
        for (const kind of kinds) {
          if (!ownedOn(ctx, cc.sceneId, t.obj.uid).has(LABEL_RENDERERS[kind])) continue
          // The residue label sits on one atom of the residue: take off every atom's.
          const sel = kind === 'residues' && t.sel !== '*' ? `byres (${t.sel})` : t.sel
          const res = await runOp(ctx, cc, 'set_atom_labels', { objId: t.obj.uid, selection: sel, format: null, rendererName: LABEL_RENDERERS[kind] })
          if (!res.ok) return res
        }
      }
      return { ok: true }
    },
  })
}

// --- size ---

/** ChimeraX's ball radius over the atom radius (its `ballScale` default). */
const BALL_SCALE = 0.3
/** `sphr` of the style `chx:ball` is made with (DefaultBallStick). */
const DEFAULT_BALL = 0.3

/** Read `atomRadius`: the radius, or what to do to it; null when it is not valid. */
function readAtomRadius(raw: string): number | 'default' | ((r: number) => number) | null {
  if (raw.toLowerCase() === 'default') return 'default'
  const n = Number(raw)
  if (!Number.isFinite(n)) return null
  // ChimeraX reads a sign as a change of the radius there is.
  if (/^[+-]/.test(raw)) return (r) => r + n
  return n > 0 ? n : null
}

/**
 * `size [spec] atomRadius r | +d | -d | default`, for any part of a model: the
 * radius the `chx:sphere` atoms are drawn with. The `chx:ball` atoms get
 * ChimeraX's fraction of it.
 */
async function setAtomRadius(ctx: WorkerContext, cc: CmdContext, targets: readonly Target[], radius: number | 'default' | ((r: number) => number)): Promise<CmdOutcome> {
  const run: RunOp = (name, args) => runOp(ctx, cc, name, args)
  for (const t of targets) {
    const owned = await ensureOwned(ctx, cc, t.obj)
    if (!owned.ok) return owned
    const { sphere, ball } = atomRenderers(owned.ids)
    if (radius === 'default' && t.sel === '*') {
      for (const rendId of [sphere, ball]) {
        const res = await runOp(ctx, cc, 'set_scalar_scheme', { rendId, scheme: 'default' })
        if (!res.ok) return res
      }
      continue
    }
    let rows: RadiusRow[]
    if (typeof radius === 'number') {
      rows = [{ selStr: t.sel, value: radius }]
    } else {
      const now = await readRadii(run, sphere)
      if (!now.ok) return now
      const changed = radius === 'default' ? mapRadii([], t.sel, (r) => r) : mapRadii(now.rows, t.sel, radius)
      rows = rowsWithAtoms(ctx, cc.sceneId, t.obj.uid, changed)
    }
    if (rows.some((r) => r.value <= 0)) return { ok: false, error: 'Error: size: cannot reduce the atom radius to 0 or less' }
    const spheres = await putRadii(run, sphere, rows)
    if (!spheres.ok) return spheres
    // At the default radii a ball is CueMol's: one radius for every element.
    const balls = radius === 'default'
      ? [{ selStr: t.sel, value: DEFAULT_BALL }]
      : rows.map((r) => ({ selStr: r.selStr, value: tidyRadius(r.value * BALL_SCALE) }))
    const done = await putRadii(run, ball, balls)
    if (!done.ok) return done
  }
  return { ok: true }
}

/**
 * `size [spec] stickRadius r`: the stick radius of the `chx:stick` and
 * `chx:ball` bonds (`bondw`; a stick's atoms are as thick as its bonds).
 * `bondw` is one value per renderer, so whole molecules only, as for
 * transparency. `ballScale` is refused: CueMol's ball is one radius for
 * every element, so no factor on the atom radius.
 */
const size = chxCommand({
  words: ['size'],
  args: [
    { name: 'objects', type: SpecArg, role: 'optional' },
    { name: 'stickRadius', type: FloatArg, role: 'keyword' },
    { name: 'atomRadius', type: StringArg, role: 'keyword' },
    { name: 'ballScale', type: StringArg, role: 'keyword' },
    { name: 'pseudobondRadius', type: StringArg, role: 'keyword', ignored: true },
    { name: 'verbose', type: StringArg, role: 'keyword', ignored: true },
  ],
  mutates: true,
  summary: 'Set the radius of atoms, and the stick radius of whole molecules.',
  async run(ctx, args, cc) {
    warnIgnored(cc, 'size', args, ['pseudobondRadius', 'verbose'])
    if (args.ballScale !== '') return unsupported('Error: size: ballScale is not supported (a CueMol ball has one radius for every element, not a factor on the atom radius)')
    if (args.atomRadius !== '') {
      const radius = readAtomRadius(args.atomRadius)
      if (radius === null) return { ok: false, error: `Error: size: atomRadius must be a positive number, a change (+0.2, -0.2) or default, not "${args.atomRadius}"` }
      const found = targetsOf(ctx, cc.sceneId, args.objects)
      if (!found.ok) return found
      const res = await setAtomRadius(ctx, cc, found.targets, radius)
      if (!res.ok || args.stickRadius === '') return res
    }
    if (args.stickRadius === '') {
      // Only an ignored size (warned above) is nothing to do, not a mistake.
      if (args.pseudobondRadius !== '') return { ok: true }
      return { ok: false, error: 'Error: size: give atomRadius or stickRadius' }
    }
    const r = Number(args.stickRadius)
    if (!(r > 0)) return { ok: false, error: 'Error: size: stickRadius must be positive' }
    const found = targetsOf(ctx, cc.sceneId, args.objects)
    if (!found.ok) return found
    const part = found.targets.find((t) => t.sel !== '*')
    if (part) return { ok: false, error: `Error: size: the stick radius is set for whole models only (CueMol has one per renderer); "${args.objects}" is part of #${part.obj.model}` }
    for (const t of found.targets) {
      const owned = await ensureOwned(ctx, cc, t.obj)
      if (!owned.ok) return owned
      const ids = atomRenderers(owned.ids)
      const value = String(r)
      const res = await setEach(ctx, cc, [ids.stick, ids.ball], 'bondw', value)
      if (!res.ok) return res
      const sphere = await setEach(ctx, cc, [ids.stick], 'sphr', value)
      if (!sphere.ok) return sphere
    }
    return { ok: true }
  },
})

export const REPR_COMMANDS: Record<string, ChxCommand> = {
  size,
  surface,
  surfaceHidePatches: hidePatchesCommand(['surface', 'hidePatches']),
  surfaceClose,
  surfaceDust,
  surfaceUndust,
  surfaceCap,
  surfaceZone,
  surfaceUnzone,
  unsurface: hidePatchesCommand(['~surface']),
  transparency,
  label,
  labelDelete: labelDeleteCommand(['label', 'delete']),
  unlabel: labelDeleteCommand(['~label']),
}

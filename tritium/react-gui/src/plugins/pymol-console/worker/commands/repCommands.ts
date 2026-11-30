/**
 * @file plugins/pymol-console/worker/commands/repCommands.ts
 * @description `show`, `hide`, `as` and `color`.
 *
 * The deepest disagreement between the two programs. In PyMOL a
 * representation is a per-atom flag: `show sticks, chain A` turns the stick
 * flag on for those atoms, adding to whatever was already shown, and `hide
 * sticks, resi 5` turns it off again for part of it. In CueMol a
 * representation is a renderer object, and a renderer has one selection.
 *
 * The bridge is a convention: **one renderer per object per representation**,
 * named `pym:<rep>`, whose selection is edited rather than replaced.
 *
 *   show rep, sel  ->  sel becomes (old) or (new)
 *   hide rep, sel  ->  sel becomes (old) and not (new)
 *   hide rep       ->  the renderer is hidden
 *   as rep, sel    ->  sel becomes (new), and the object's other pym
 *                      renderers are hidden
 *
 * The name prefix matters: it keeps the console out of renderers the user
 * made through the GUI. Those are theirs, and a command that silently
 * rewrote their selection would be worse than one that does nothing.
 */

import { getNewRendererOptions } from '@renderer/worker/server/services/rend/getNewRendererOptions'
import { getGenericProps } from '@renderer/worker/server/services/props/read'
import { getSelHitCount } from '@renderer/worker/server/services/select/getSelHitCount'
import { simplifySel } from '@renderer/worker/server/services/helpers/simplifySel'
import type { SceneTreeNode } from '@renderer/worker/shared/sceneTreeTypes'
import type { SceneObjectEntry } from '@renderer/worker/server/services/scene/listSceneObjects'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { CmdContext, CmdOutcome, PymCommand } from './types'
import { OWNED, SURFACE_BASE, isAllSelection, moleculeSelections, molecules, renderersOf, resolveObjects, resolveRenderers, runOp, setVisible, showMolColour, shownProp, writeShown } from './helpers'
import type { MoleculeSelection } from './helpers'
import { removeConsoleLabels, setConsoleLabelsVisible } from './labelCommands'
import { interpretShortcut } from '@plugins/console/worker/dialect-api'
import { toCueMolColor } from './pymolColors'
import { applyRememberedSettings } from './repSettings'
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver'
import { getObjectColoringClassName } from '@renderer/worker/server/services/coloring/colorTargets'
import { PER_ATOM_COLORING } from '@renderer/worker/server/catalog/ops/atomColorOps'
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord'
import { applySceneLook } from './sceneSettings'


/**
 * PyMOL representation names as CueMol renderer types.
 *
 * Only the ones that mean the same thing. PyMOL's `mesh` and `volume` are
 * density representations in CueMol and belong to a map object, not a
 * molecule, so they are refused by name rather than mapped to something
 * close. `dots` on a molecule is a surface drawn as points (`REP_PROPS`).
 */
const REPRESENTATIONS: Readonly<Record<string, string>> = {
  lines: 'simple',
  sticks: 'ballstick',
  spheres: 'cpk',
  // PyMOL's cartoon (helix / sheet shapes) is what CueMol calls a ribbon.
  cartoon: 'ribbon',
  // PyMOL's ribbon is the CA trace, straight segments from atom to atom.
  ribbon: 'tracestick',
  surface: 'dsurface',
  // PyMOL's dots on a molecule are its van der Waals surface as points.
  dots: 'dsurface',
  nonbonded: 'simple',
  nb_spheres: 'cpk',
}

/**
 * PyMOL's nonbonded atoms (waters, ions): the atoms bonded to nothing. Its
 * lines draw only bonds, and `nonbonded` / `nb_spheres` only these atoms;
 * CueMol's line renderer draws both, an unbonded atom as a point.
 *
 * CueMol's `(X) neighbor 1` leaves X itself out, so "bonded to anything" is
 * the union over groups that each bond crosses: carbon, oxygen, hydrogen and
 * the rest. Only waters and hetero groups are looked at (a polymer atom is
 * always bonded), and a carbon there is taken as bonded.
 */
const NONBONDED =
  '((water) or (ligand)) and not (elem C)' +
  ' and not ((elem C) neighbor 1) and not ((elem O) neighbor 1) and not ((elem H) neighbor 1)' +
  ' and not ((not (elem C or elem O or elem H)) neighbor 1)'

/**
 * The renderer and selection a representation acts on. `nonbonded` is the
 * line renderer kept to the unbonded atoms, and `lines` the same renderer
 * kept to the bonded ones, so `hide nonbonded` takes the waters off the
 * lines and `as lines` does not bring them back.
 */
function repTarget(rep: string, selStr: string): { rep: string; selStr: string } {
  if (rep === 'nonbonded') return { rep: 'lines', selStr: `(${selStr}) and (${NONBONDED})` }
  if (rep === 'lines') return { rep, selStr: `(${selStr}) and not (${NONBONDED})` }
  if (rep === 'nb_spheres') return { rep, selStr: `(${selStr}) and (${NONBONDED})` }
  return { rep, selStr }
}

const UNSUPPORTED_REPS: Readonly<Record<string, string>> = {
  mesh: 'mesh: a density representation; use isomesh on a map object',
  // `volume` (gpu_mapvol) is not wired up; naming a command that does not
  // exist would be worse than saying so.
  volume: 'volume: not available from this console',
  slice: 'slice: CueMol has no slice representation',
  cell: 'cell: use the unit cell renderer from the GUI',
  ellipsoids: 'ellipsoids: use the anisou renderer from the GUI',
}

/**
 * Renderer styles for representations whose CueMol default looks unlike
 * PyMOL's. A PyMOL stick has no ball, only joints capped at the stick
 * radius, which is CueMol's Stick style rather than its ball-and-stick
 * default. The colouring style is the one the default list carries.
 */
const REP_STYLES: Readonly<Record<string, string>> = {
  sticks: 'StickBallStick',
}

/** Renderer properties a representation is drawn with, beyond its type. */
const REP_PROPS: Readonly<Record<string, readonly [string, string][]>> = {
  dots: [['surftype', 'vdw'], ['drawmode', 'point']],
}

/** A console renderer that draws one class of residues of another representation. */
interface Companion {
  /** Its representation name (`pym:<rep>`). */
  rep: string
  /** The residues it draws; the main renderer draws the rest. */
  scope: string
}

/**
 * Console renderers that draw part of another representation. PyMOL's
 * cartoon covers nucleic acids too, which CueMol draws with `nucl`: the load
 * preset makes it as `pym:nucl`, and whatever a command does to cartoon it
 * does to that renderer as well (it is never created by a command).
 *
 * Each keeps to its scope, and the main renderer to the rest: `show cartoon`
 * would otherwise widen `nucl` to the protein and the ribbon to the nucleic
 * acid, each drawing what the other already does.
 */
const COMPANIONS: Readonly<Record<string, readonly Companion[]>> = {
  cartoon: [{ rep: 'nucl', scope: 'nucleic' }],
}

/**
 * The console name of each load-preset member, by renderer type, where the
 * two differ (`pym:nucl` keeps its name, see COMPANIONS).
 */
const PRESET_MEMBER_REPS: Readonly<Record<string, string>> = {
  ribbon: 'cartoon',
  ballstick: 'sticks',
  cpk: 'spheres',
  simple: 'lines',
}

/** Read one renderer property as a string. */
function readProp(
  ctx: WorkerContext,
  sceneId: number,
  rendId: number,
  propName: string,
): string | null {
  const props = getGenericProps(ctx, { sceneId, nodeId: rendId, nodeType: 'renderer' })
  if (!props.ok) return null
  const entry = props.entries.find((e) => e.key === propName)
  return entry === undefined ? null : String(entry.value)
}


/** The console's renderer of this type on this object, if it made one. */
function ownedRenderer(
  ctx: WorkerContext,
  sceneId: number,
  objId: number,
  rep: string,
): SceneTreeNode | null {
  return renderersOf(ctx, sceneId, objId).find((r) => r.name === `${OWNED}${rep}`) ?? null
}

/** Make the console's renderer for this representation (`create_renderer`, then its styles). */
async function createOwned(
  ctx: WorkerContext,
  cc: CmdContext,
  obj: SceneObjectEntry,
  rep: string,
  rendererType: string,
  selStr: string,
): Promise<CmdOutcome> {
  // Read first, so a type the object cannot draw is refused in PyMOL's words.
  const options = getNewRendererOptions(ctx, {
    sceneId: cc.sceneId,
    sourceNodeId: obj.uid,
    sourceNodeType: 'object',
  })
  if (!options.ok || !options.rendererTypes.includes(rendererType)) {
    return { ok: false, error: `Error: "${obj.name}" cannot show ${rep}` }
  }
  const name = `${OWNED}${rep}`
  const surface = shownProp(name) === 'showsel'
  const created = await runOp(ctx, cc, 'create_renderer', {
    objId: obj.uid,
    rendererType,
    name,
    selection: surface ? SURFACE_BASE : selStr,
    centerView: false,
  })
  const rendId = created.ok ? (created.data as { rendererId?: number } | undefined)?.rendererId : undefined
  if (rendId === undefined || (surface && !(await writeShown(ctx, cc, rendId, name, selStr)))) {
    return { ok: false, error: `Error: could not create ${rep} on "${obj.name}"` }
  }
  const style = REP_STYLES[rep]
  if (style) {
    const styled = await runOp(ctx, cc, 'set_renderer_styles', { rendId, styles: style })
    if (!styled.ok) return styled
  }
  for (const [prop, value] of REP_PROPS[rep] ?? []) {
    const set = await runOp(ctx, cc, 'set_node_prop', { nodeType: 'renderer', nodeId: rendId, prop, value })
    if (!set.ok) return set
  }
  // The atoms' own colours, before the remembered settings (a `surface_color`
  // set earlier adds its line to this paint).
  await ensureAtomColours(ctx, cc, obj.uid)
  await showMolColour(ctx, cc, rendId)
  await applyRememberedSettings(ctx, cc, rep, rendId)
  await applySceneLook(ctx, cc, rendId, rendererType)
  return { ok: true }
}

/**
 * Every representation name PyMOL accepts (constants.py `repmasks`), for its
 * unique-prefix shortcuts: `stick`, `cart` and `surf` are all valid PyMOL.
 */
const PYMOL_REPS: readonly string[] = [
  'everything', 'sticks', 'spheres', 'surface', 'labels', 'nb_spheres', 'cartoon',
  'ribbon', 'lines', 'mesh', 'dots', 'dashes', 'nonbonded', 'cell', 'cgo', 'callback',
  'extent', 'slice', 'angles', 'dihedrals', 'ellipsoids', 'volume', 'wire', 'licorice',
]

/**
 * PyMOL's compound names, as the console representations they stand for.
 * `wire` is lines + nonbonded, which CueMol draws with one renderer.
 */
const COMPOUND_REPS: Readonly<Record<string, readonly string[]>> = {
  wire: ['lines', 'nonbonded'],
  licorice: ['sticks'],
}

/** What a representation argument asks for. */
interface RepRequest {
  /** Console representations (REPRESENTATIONS keys), in the order given. */
  reps: string[]
  /** Whether labels are among them. */
  labels: boolean
}

/**
 * Read a representation argument: one or more names separated by spaces,
 * each a PyMOL name or an unambiguous prefix of one (`_rep_to_repmask`).
 * `everything` means every representation the console draws, quietly
 * leaving out the ones CueMol has no molecule renderer for; naming one of
 * those explicitly says why.
 */
function readReps(raw: string): { ok: true; req: RepRequest } | { ok: false; error: string; unsupported?: true } {
  const req: RepRequest = { reps: [], labels: false }
  const add = (rep: string): void => { if (!req.reps.includes(rep)) req.reps.push(rep) }
  const words = raw.trim().toLowerCase().split(/\s+/).filter((w) => w !== '')
  if (words.length === 0) return { ok: false, error: 'Error: no representation given' }
  for (const word of words) {
    const found = interpretShortcut(word, PYMOL_REPS)
    if (found.kind === 'none') {
      const known = Object.keys(REPRESENTATIONS).sort().join(', ')
      return { ok: false, error: `Error: unknown representation "${word}" (one of ${known}, labels, everything)` }
    }
    if (found.kind === 'ambiguous') {
      return { ok: false, error: `Error: ambiguous representation "${word}": ${found.candidates.join(', ')}` }
    }
    const rep = found.name
    if (rep === 'everything') {
      Object.keys(REPRESENTATIONS).forEach(add)
      req.labels = true
    } else if (rep === 'labels') {
      req.labels = true
    } else if (COMPOUND_REPS[rep]) {
      COMPOUND_REPS[rep].forEach(add)
    } else if (REPRESENTATIONS[rep] !== undefined) {
      add(rep)
    } else {
      const reason = UNSUPPORTED_REPS[rep] ?? `${rep}: not available from this console`
      // A PyMOL representation CueMol does not draw: skipped, not a stop.
      return { ok: false, error: `Error: ${reason}`, unsupported: true }
    }
  }
  return { ok: true, req }
}

/** Hide a console renderer and empty what it draws, so a later show starts afresh. */
async function hideOwned(ctx: WorkerContext, cc: CmdContext, rend: SceneTreeNode): Promise<void> {
  // Emptied as well as hidden: `show rep, sel` unions with what the renderer
  // already draws, and without this the atoms hidden here would come back.
  await writeShown(ctx, cc, rend.id, rend.name, 'none')
  await setVisible(ctx, cc, rend.id, 'renderer', false)
}

/** Apply one representation of a show / hide / as to one molecule. */
async function applyRep(
  ctx: WorkerContext,
  cc: CmdContext,
  name: 'show' | 'hide' | 'as',
  item: MoleculeSelection,
  rep: string,
  whole: boolean,
): Promise<CmdOutcome> {
  const target = repTarget(rep, item.selStr)
  // lines and nonbonded share one renderer, so neither hides it whole.
  const shared = rep === 'lines' || rep === 'nonbonded'
  return applyRepTo(ctx, cc, name, { ...item, selStr: target.selStr }, target.rep, whole && !shared)
}

/** Apply a show / hide / as to the console renderer of `rep`, with the selection as given. */
async function applyRepTo(
  ctx: WorkerContext,
  cc: CmdContext,
  name: 'show' | 'hide' | 'as',
  item: MoleculeSelection,
  rep: string,
  whole: boolean,
): Promise<CmdOutcome> {
  const { obj, selStr } = item
  const scopes: string[] = []
  for (const companion of COMPANIONS[rep] ?? []) {
    const other = ownedRenderer(ctx, cc.sceneId, obj.uid, companion.rep)
    if (!other) continue
    scopes.push(companion.scope)
    const res = await updateOwned(ctx, cc, name, item, other, rep, whole, companion.scope)
    if (!res.ok) return res
  }
  const scope = scopes.length > 0 ? `not (${scopes.join(' or ')})` : undefined
  const existing = ownedRenderer(ctx, cc.sceneId, obj.uid, rep)
  if (!existing) {
    if (name === 'hide') return { ok: true }
    const type = rep === 'cartoon' ? cartoonTypeOf(cc.sceneId, obj.uid) : undefined
    const made = await createOwned(ctx, cc, obj, rep, type ? 'tube' : REPRESENTATIONS[rep], scoped(selStr, scope))
    if (made.ok && type) {
      const rend = ownedRenderer(ctx, cc.sceneId, obj.uid, rep)
      if (rend) return applyCartoonType(ctx, cc, rend.id, type)
    }
    return made
  }
  return updateOwned(ctx, cc, name, item, existing, rep, whole, scope)
}

// --- cartoon <type> ---

/** The cartoon type set per molecule (`cartoon putty`), for cartoons shown later. sceneId -> molecule uid -> type. */
const cartoonTypes = new Map<number, Map<number, 'tube' | 'putty'>>()

function cartoonTypeOf(sceneId: number, molId: number): 'tube' | 'putty' | undefined {
  return cartoonTypes.get(sceneId)?.get(molId)
}

/** A tube renderer drawn plain (`tube`) or with its radius from the B-factors (`putty`). */
async function applyCartoonType(ctx: WorkerContext, cc: CmdContext, rendId: number, type: 'tube' | 'putty'): Promise<CmdOutcome> {
  const writes: [string, string][] = type === 'putty' ? [['putty_mode', 'scale1'], ['putty_tgt', 'bfac']] : [['putty_mode', 'none']]
  for (const [prop, value] of writes) {
    const res = await runOp(ctx, cc, 'set_node_prop', { nodeType: 'renderer', nodeId: rendId, prop, value })
    if (!res.ok) return res
  }
  return { ok: true }
}

/** PyMOL's cartoon types, by name and by number (cartoon.py). */
const CARTOON_TYPES = ['skip', 'automatic', 'loop', 'rectangle', 'oval', 'tube', 'arrow', 'dumbbell', 'putty']

/**
 * `cartoon type, selection`. CueMol draws a cartoon's shape per renderer,
 * so the types that are a whole drawing of their own are taken for the
 * molecule's cartoon: `tube` and `putty` (B-factor radius) redraw it as a
 * tube renderer, `automatic` back as the ribbon. The per-region shapes
 * (`loop`, `rectangle`, `oval`, `arrow`, `dumbbell`, `skip`) have no
 * counterpart and are skipped. The type is kept for the molecule, so a
 * cartoon shown later is drawn the same way.
 */
const cartoon: PymCommand = {
  name: 'cartoon',
  params: [{ name: 'type' }, { name: 'selection', default: '(all)' }],
  mode: 'strict',
  mutates: true,
  summary: 'Draw the cartoon as a tube or putty (B-factor radius), or back to automatic.',
  completions: [null, { source: 'selections', description: 'selection', suffix: '' }],
  async run(ctx, args, cc) {
    const raw = args.type.trim().toLowerCase()
    const byNumber = /^-?\d+$/.test(raw) ? CARTOON_TYPES[Number(raw) + 1] : undefined
    const found = byNumber ? { kind: 'found' as const, name: byNumber } : interpretShortcut(raw, CARTOON_TYPES)
    if (found.kind !== 'found') return { ok: false, error: `Error: unknown cartoon type "${args.type.trim()}"` }
    const type = found.name
    if (type !== 'tube' && type !== 'putty' && type !== 'automatic') {
      return { ok: false, error: `Error: cartoon ${type}: CueMol draws one cartoon shape per molecule; a region of its own shape is not supported`, unsupported: true }
    }
    const sels = moleculeSelections(ctx, cc.sceneId, args.selection)
    if (!sels.ok) return sels
    if (!isAllSelection(args.selection) && !sels.named) cc.warn(`cartoon ${type}: applied to the whole cartoon of each molecule`)
    for (const { obj } of sels.items) {
      const types = cartoonTypes.get(cc.sceneId) ?? new Map<number, 'tube' | 'putty'>()
      cartoonTypes.set(cc.sceneId, types)
      if (type === 'automatic') types.delete(obj.uid)
      else types.set(obj.uid, type)
      const rend = ownedRenderer(ctx, cc.sceneId, obj.uid, 'cartoon')
      if (!rend) continue
      const want = type === 'automatic' ? REPRESENTATIONS.cartoon : 'tube'
      let rendId = rend.id
      if (rend.className !== want) {
        const res = await runOp(ctx, cc, 'set_renderer_type', { rendId, rendererType: want })
        if (!res.ok) return { ok: false, error: `Error: cartoon ${type}: could not redraw the cartoon of "${obj.name}"` }
        rendId = (res.data as { rendererId: number }).rendererId
      }
      if (type !== 'automatic') {
        const res = await applyCartoonType(ctx, cc, rendId, type)
        if (!res.ok) return res
      }
    }
    return { ok: true }
  },
}

/** `selStr` kept to `scope`, when there is one. */
function scoped(selStr: string, scope: string | undefined): string {
  return scope === undefined ? selStr : `(${selStr}) and (${scope})`
}

/** Apply a show / hide / as to a console renderer that already exists. */
async function updateOwned(
  ctx: WorkerContext,
  cc: CmdContext,
  name: 'show' | 'hide' | 'as',
  item: MoleculeSelection,
  existing: SceneTreeNode,
  rep: string,
  whole: boolean,
  scope?: string,
): Promise<CmdOutcome> {
  const { obj } = item
  // A hide only narrows what is drawn, so it never leaves the scope.
  const selStr = name === 'hide' ? item.selStr : scoped(item.selStr, scope)
  if (name === 'hide' && whole) {
    await hideOwned(ctx, cc, existing)
    return { ok: true }
  }
  // It is there: combine with what it already draws, which is what makes
  // show additive and hide subtractive the way PyMOL's flags are.
  // An empty selection is one never set (the renderer a load makes), which
  // draws everything.
  const current = readProp(ctx, cc.sceneId, existing.id, shownProp(existing.name))?.trim() || '*'
  // show / hide wrap what is drawn; simplified, so that repeating them does
  // not nest the expression deeper each time
  const next =
    name === 'as'
      ? selStr
      : simplifySel(
          ctx,
          name === 'show' ? `(${current}) or (${selStr})` : `(${current}) and not (${selStr})`,
          cc.sceneId,
        )
  if (!(await writeShown(ctx, cc, existing.id, existing.name, next))) {
    return { ok: false, error: `Error: could not change ${rep} on "${obj.name}"` }
  }
  await setVisible(ctx, cc, existing.id, 'renderer', true)
  return { ok: true }
}

/**
 * `show` / `hide` / `as` (and `show_as`), which differ only in how the
 * selection is combined.
 *
 * As in PyMOL (`_showhide`), a first argument that is empty, `all`, or looks
 * like a selection (has `(` or `/`) is the selection, and the representation
 * is then `wire` for show / as and `everything` for hide: `hide` alone hides
 * everything, `show` alone shows lines.
 */
function repCommand(name: 'show' | 'hide' | 'as', alias?: string): PymCommand {
  return {
    name: alias ?? name,
    params: [
      { name: 'representation', default: '' },
      { name: 'selection', default: '' },
      ...(name === 'as' ? [] : [{ name: 'state', default: '0' }]),
    ],
    mode: 'strict',
    mutates: true,
    summary:
      name === 'show'
        ? 'Add representations over a selection (show alone: lines).'
        : name === 'hide'
          ? 'Take representations off a selection (hide alone: everything).'
          : 'Show one representation and hide the rest.',
    completions: [
      { source: 'representations', description: 'representation', suffix: ', ' },
      { source: 'selections', description: 'selection', suffix: '' },
    ],
    async run(ctx, args, cc): Promise<CmdOutcome> {
      let repArg = args.representation.trim()
      let selArg = args.selection.trim()
      if (selArg === '' && (repArg === '' || repArg === 'all' || repArg.includes('(') || repArg.includes('/'))) {
        selArg = repArg
        repArg = name === 'hide' ? 'everything' : 'wire'
      }
      const parsed = readReps(repArg)
      if (!parsed.ok) return parsed
      const { req } = parsed

      // A measurement (or an isomesh) named instead of atoms: PyMOL's
      // `hide labels, dist` hides its value, `hide everything, dist` all of it.
      if (selArg !== '' && !isAllSelection(selArg) && resolveObjects(ctx, cc.sceneId, selArg).length === 0) {
        const rends = resolveRenderers(ctx, cc.sceneId, selArg)
        if (rends.length > 0) {
          const on = name !== 'hide'
          for (const r of rends) {
            if (req.labels) {
              const has = getGenericProps(ctx, { sceneId: cc.sceneId, nodeId: r.rendId, nodeType: 'renderer' })
              if (has.ok && has.entries.some((e) => e.key === 'showlabel')) {
                await runOp(ctx, cc, 'set_node_prop', { nodeType: 'renderer', nodeId: r.rendId, prop: 'showlabel', value: String(on) })
              }
            }
            if (req.reps.length > 0) await setVisible(ctx, cc, r.rendId, 'renderer', on)
          }
          return { ok: true }
        }
      }

      // Nothing loaded yet (`as cartoon` at the top of a script): nothing to do, as in PyMOL.
      if (molecules(ctx, cc.sceneId).length === 0) return { ok: true }
      const whole = isAllSelection(selArg)
      // `hide labels` over everything hides the measurements' values too.
      if (req.labels && whole) await setMeasurementLabels(ctx, cc, name !== 'hide')
      const sels = moleculeSelections(ctx, cc.sceneId, selArg)
      if (!sels.ok) return sels

      for (const item of sels.items) {
        if (name === 'as') {
          // Everything else this console put on the object steps aside: all
          // of it for the whole object, else only over the selection (PyMOL's
          // `as` is hide everything, then show, on the selection).
          const kept = whole ? req.reps.flatMap((r) => [r, ...(COMPANIONS[r] ?? []).map((c) => c.rep)]) : []
          for (const other of renderersOf(ctx, cc.sceneId, item.obj.uid)) {
            const otherRep = other.name.slice(OWNED.length)
            if (!other.name.startsWith(OWNED) || kept.includes(otherRep) || otherRep === 'labels' || otherRep === '') continue
            if (whole) await hideOwned(ctx, cc, other)
            else await updateOwned(ctx, cc, 'hide', item, other, otherRep, false)
          }
        }
        for (const rep of req.reps) {
          // Over part of the object the reps were just taken off it, so they
          // are added; `as wire` adds nonbonded to the lines on the same renderer.
          const adds = name === 'as' && (!whole || (rep === 'nonbonded' && req.reps.includes('lines')))
          const how = adds ? 'show' : name
          const res = await applyRep(ctx, cc, how, item, rep, whole)
          if (!res.ok) return res
        }
      }

      if (req.labels) {
        // Labels have their text; only showing, hiding, or taking them off
        // part of the molecule means anything here. A hide takes them off:
        // hidden but kept, a later `label` (which shows the renderer) would
        // bring them back with it.
        if (name === 'hide') {
          if (!(await removeConsoleLabels(ctx, cc, sels.items))) {
            return { ok: false, error: `Error: "${selArg}" did not compile` }
          }
        } else {
          await setConsoleLabelsVisible(ctx, cc, sels.items, true)
          if (!whole) cc.warn('labels: shown whole; add labels with label <selection>, <expression>')
        }
      }
      return { ok: true }
    },
  }
}

/** Show or hide the value of every measurement (`atomintr` renderers). */
async function setMeasurementLabels(ctx: WorkerContext, cc: CmdContext, on: boolean): Promise<void> {
  for (const mol of molecules(ctx, cc.sceneId)) {
    for (const r of renderersOf(ctx, cc.sceneId, mol.uid)) {
      if (r.className !== 'atomintr') continue
      await runOp(ctx, cc, 'set_node_prop', { nodeType: 'renderer', nodeId: r.id, prop: 'showlabel', value: String(on) })
    }
  }
}

/** Give whole renderers one colour (their `color` property), as PyMOL colours a whole object. */
async function colourRenderers(ctx: WorkerContext, cc: CmdContext, colorName: string, rendIds: readonly number[]): Promise<CmdOutcome> {
  const colour = toCueMolColor(colorName)
  if (colour === null) return { ok: false, error: `Error: unknown color: "${colorName}"` }
  for (const id of rendIds) {
    const res = await runOp(ctx, cc, 'set_node_prop', { nodeType: 'renderer', nodeId: id, prop: 'color', value: colour })
    if (!res.ok) return { ok: false, error: `Error: this renderer has no colour of its own to set` }
  }
  return { ok: true }
}

const color: PymCommand = {
  name: 'color',
  params: [
    { name: 'color' },
    { name: 'selection', default: 'all' },
    { name: 'quiet', default: '1' },
    { name: 'flags', default: '0' },
  ],
  mode: 'legacy',
  mutates: true,
  summary: 'Colour part of what the console draws.',
  completions: [
    { source: 'colors', description: 'color', suffix: ', ' },
    { source: 'selections', description: 'selection', suffix: '' },
  ],
  async run(ctx, args, cc) {
    // A measurement or a map contour is a renderer here and an object in
    // PyMOL (`color yellow, hbond_a`, `color grey, mesh1`): its own colour.
    const sel = args.selection.trim()
    if (resolveObjects(ctx, cc.sceneId, sel).length === 0) {
      // `dist\*` (a star escaped for a document) names the distances too.
      const rends = resolveRenderers(ctx, cc.sceneId, sel.replace(/\\\*/g, '*'))
      if (rends.length > 0) return colourRenderers(ctx, cc, args.color, rends.map((r) => r.rendId))
    }
    return paintSelection(ctx, cc, args.color, args.selection)
  },
}

/**
 * PyMOL's element colours, for `color atomic` (and the `util.cba*` family,
 * which colour everything but carbon this way). The elements PyMOL scripts
 * meet in proteins, nucleic acids, ligands and ions; carbon is included, as
 * `atomic` colours it too.
 */
const ATOMIC_COLORS: Readonly<Record<string, string>> = {
  C: 'carbon', N: 'nitrogen', O: 'oxygen', S: 'sulfur', H: 'hydrogen', P: 'phosphorus',
  FE: 'iron', ZN: 'zinc', MG: 'magnesium', CA: 'calcium', NA: 'sodium', K: 'potassium',
  CL: 'chlorine', BR: 'bromine', I: 'iodine', F: 'fluorine', SE: 'selenium',
  MN: 'manganese', CU: 'copper', CO: 'cobalt', NI: 'nickel',
}

/**
 * Colour what `selection` matches in the console's renderers: `color`, and
 * the colouring helpers built on it (`util.cba*`, `util.cbc`).
 *
 * `atomic` paints each element its PyMOL colour, one paint entry per element.
 */
export async function paintSelection(
  ctx: WorkerContext,
  cc: CmdContext,
  colorName: string,
  selection: string,
): Promise<CmdOutcome> {
  const paints: { sel: (s: string) => string; colour: string }[] = []
  if (colorName.trim().toLowerCase() === 'atomic') {
    for (const [elem, name] of Object.entries(ATOMIC_COLORS)) {
      paints.push({ sel: (s) => `(${s}) and (elem ${elem})`, colour: toCueMolColor(name) ?? name })
    }
  } else {
    const colour = toCueMolColor(colorName)
    if (colour === null) return { ok: false, error: `Error: unknown color: "${colorName}"` }
    paints.push({ sel: (s) => s, colour })
  }

  const sels = moleculeSelections(ctx, cc.sceneId, selection)
  if (!sels.ok) return sels

  for (const { obj, selStr } of sels.items) {
    // Nothing matched here: nothing to colour, which is no error in PyMOL.
    const hits = getSelHitCount(ctx, { sceneId: cc.sceneId, molId: obj.uid, selStr }).count
    if (hits === null) return { ok: false, error: `Error: "${selection.trim()}" did not compile` }
    if (hits === 0) continue
    // The atoms' colour, which every representation (shown now or later) draws.
    for (const p of paints) {
      const res = await runOp(ctx, cc, 'set_atom_colors', { objId: obj.uid, selection: p.sel(selStr), color: p.colour })
      if (!res.ok) return { ok: false, error: `Error: could not colour "${selection.trim()}"` }
    }
  }
  return { ok: true }
}

/**
 * Give the molecule its per-atom colour table (`set_atom_colors` with no
 * colour), made from its current colouring, unless it has one: a molecule
 * the console did not load (GUI, another console) gets it here.
 */
export async function ensureAtomColours(ctx: WorkerContext, cc: CmdContext, molId: number): Promise<void> {
  const scene = getSceneOrNull(ctx, cc.sceneId)
  const mol = scene?.getObject(molId) as unknown as MolCoord | null
  if (!mol || getObjectColoringClassName(mol) === PER_ATOM_COLORING) return
  await runOp(ctx, cc, 'set_atom_colors', { objId: molId, selection: '', color: null })
}

/**
 * The console representation a CueMol renderer type draws, for naming the
 * renderer `load` / `fetch` make so the console treats it as its own.
 */
export function repOfRendererType(type: string): string | null {
  // lines before nonbonded: both are 'simple', and lines is what PyMOL shows.
  for (const rep of ['lines', 'sticks', 'spheres', 'cartoon', 'ribbon', 'surface']) {
    if (REPRESENTATIONS[rep] === type) return rep
  }
  return null
}

/**
 * Give the members of the load preset just made on `objectName` (named
 * `pym:<type>`, see fileCommands.ts) the console's representation names, so
 * `hide sticks` or `set stick_radius` reach them. The newest object of that
 * name is the one just loaded.
 */
export async function adoptPresetRenderers(ctx: WorkerContext, cc: CmdContext, objectName: string): Promise<void> {
  const mol = molecules(ctx, cc.sceneId, objectName).at(-1)
  if (!mol) return
  for (const rend of renderersOf(ctx, cc.sceneId, mol.uid)) {
    const rep = PRESET_MEMBER_REPS[rend.name.slice(OWNED.length)]
    if (!rend.name.startsWith(OWNED) || rep === undefined) continue
    await runOp(ctx, cc, 'rename_node', { nodeId: rend.id, nodeType: 'renderer', name: `${OWNED}${rep}` })
  }
  // The atoms' own colours from the start, looking as CueMol's default does
  // (PerAtomColoring keeps the element colours), so a `color` or a
  // representation shown later needs no switch.
  await ensureAtomColours(ctx, cc, mol.uid)
  for (const rend of renderersOf(ctx, cc.sceneId, mol.uid)) {
    if (rend.name.startsWith(OWNED)) await showMolColour(ctx, cc, rend.id)
  }
}

/** The representation names this console accepts, for completion. */
export function representationNames(): string[] {
  return Object.keys(REPRESENTATIONS).sort()
}

export const REP_COMMANDS: PymCommand[] = [
  cartoon,
  repCommand('show'),
  repCommand('hide'),
  repCommand('as'),
  // The name PyMOL's own scripts use; `as` is the keyword alias of it.
  repCommand('as', 'show_as'),
  color,
]

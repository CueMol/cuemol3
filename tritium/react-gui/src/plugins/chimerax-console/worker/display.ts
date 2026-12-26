/**
 * @file plugins/chimerax-console/worker/display.ts
 * @description What ChimeraX shows, as the console's own renderers.
 *
 * ChimeraX keeps a display flag and a style per atom and a ribbon flag per
 * residue. CueMol draws what a renderer's selection holds, so the ChX
 * console keeps one renderer per atom style and one for the ribbon on each
 * molecule, named `chx:...`. Renderers not named `chx:` are never touched.
 *
 * Ribbons: the renderers' selections are the state. Each command reads them,
 * works out the new selections, and writes them back through ops, in the
 * submission's undo transaction -- so undo (from the console or the GUI)
 * puts back the state the next command reads, and an edit made in the GUI
 * is where the next command starts from.
 *
 * Atoms: a hidden atom keeps its style, which no renderer can hold, so the
 * console keeps a per-atom state of its own (`displayState.ts`) and writes
 * the atom renderers from it. A selection of an atom renderer edited in the
 * GUI is set back from that state by the next command that changes atoms.
 *
 * All renderers are made together the first time the console touches a
 * molecule, so a colour given to "atoms" is in every atom renderer and stays
 * when an atom moves from one style to another.
 *
 * Nucleic acids: the backbone is drawn by `chx:nucl` (a tube through the
 * phosphates) and the bases by `chx:nuclbase` (a `nucl` renderer drawing no
 * tube), both following the cartoon (`show` / `hide` cartoons). The bases
 * are slabs or a ladder while `chx:nuclbase` is shown (`nucleotides`), and
 * drawn by nothing (atoms) while it is hidden. ChimeraX ties the slabs to
 * the base atoms' display instead: here hiding the cartoon hides the slabs
 * too, and hiding the atoms leaves them.
 */

import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { objectNodes, rendererNodesOf } from '@renderer/worker/server/plugin-api/catalog'
import { getGenericProps } from '@renderer/worker/server/plugin-api/scene'
// Read-only helpers (op-catalog.md 3.1: reading a property or a paint state
// is not an operation of its own).
import type { CmdContext } from '@plugins/console/worker/dialect-api'
import { NONE } from './spec/emit'
import type { NumberedObject } from './models'
import { runOp } from './runOp'
import { readSel, union } from './selAlgebra'

/** The prefix of the console's own renderers. */
export const OWNED = 'chx:'

/** A renderer the console keeps on each molecule. */
interface OwnedKind {
  name: string
  type: string
  styles: string
  /** What it is limited to (the ribbon draws proteins, `nucl` nucleic acids). */
  scope?: string
  /** Properties set after the styles, which the styles do not give. */
  props?: readonly [string, string][]
  /** Made hidden (`chx:nuclbase` is shown only while bases are slabs or a ladder). */
  hidden?: boolean
}

/** The atom renderers, one per ChimeraX atom style. */
export const ATOM_STYLES = {
  stick: { name: 'chx:stick', type: 'ballstick', styles: 'StickBallStick,DefaultCPKColoring' },
  ball: { name: 'chx:ball', type: 'ballstick', styles: 'DefaultBallStick,DefaultCPKColoring' },
  sphere: { name: 'chx:sphere', type: 'cpk', styles: 'DefaultCPK,DefaultCPKColoring' },
} as const satisfies Record<string, OwnedKind>

export type AtomStyle = keyof typeof ATOM_STYLES

/** The ribbon renderers: the protein cartoon and its nucleic acid companion. */
export const CARTOONS: readonly OwnedKind[] = [
  { name: 'chx:cartoon', type: 'ribbon', styles: 'DefaultRibbon,DefaultHSCPaint', scope: 'protein' },
  // A tube along the phosphates, drawn as `nucl`'s tube was (DefaultNucl: pivot P, a round
  // square section); a `tube` cannot take DefaultNucl itself. The bases are chx:nuclbase's.
  {
    name: 'chx:nucl', type: 'tube', styles: 'DefaultHSCPaint', scope: 'nucleic',
    props: [['pivotatom', 'P'], ['axialdetail', '8'], ['section.type', 'roundsquare'], ['section.width', '0.4'], ['section.tuber', '2.5']],
  },
]

/** The renderer drawing nucleic acid bases as slabs (`base_type` detail1) or a ladder (basepair). */
export const NUCL_BASE: OwnedKind = {
  name: 'chx:nuclbase',
  type: 'nucl',
  styles: 'DefaultNucl',
  scope: 'nucleic',
  props: [['show_tube', 'false'], ['base_type', 'detail1']],
  hidden: true,
}

const ALL_KINDS: readonly OwnedKind[] = [...Object.values(ATOM_STYLES), ...CARTOONS, NUCL_BASE]

/** The console's renderers on a molecule, by name, with their uids. */
export function ownedOn(ctx: WorkerContext, sceneId: number, objId: number): Map<string, number> {
  const obj = objectNodes(ctx, sceneId).find((o) => o.id === objId)
  const out = new Map<string, number>()
  if (!obj) return out
  for (const n of rendererNodesOf(obj)) if (n.type === 'renderer' && n.name.startsWith(OWNED)) out.set(n.name, n.id)
  return out
}

/**
 * The console's renderers on `obj`, made now if missing (drawing nothing),
 * with the styles of their kind.
 */
export async function ensureOwned(ctx: WorkerContext, cc: CmdContext, obj: NumberedObject): Promise<{ ok: true; ids: Map<string, number> } | { ok: false; error: string; unsupported?: true }> {
  const ids = ownedOn(ctx, cc.sceneId, obj.uid)
  for (const kind of ALL_KINDS) {
    if (ids.has(kind.name)) continue
    const made = await runOp(ctx, cc, 'create_renderer', {
      objId: obj.uid, rendererType: kind.type, name: kind.name, selection: NONE, centerView: false,
    })
    if (!made.ok) return made
    const id = ownedOn(ctx, cc.sceneId, obj.uid).get(kind.name)
    if (id === undefined) return { ok: false, error: `Error: could not make ${kind.name} on "${obj.name}"` }
    ids.set(kind.name, id)
    const styled = await runOp(ctx, cc, 'set_renderer_styles', { rendId: id, styles: kind.styles })
    if (!styled.ok) return styled
    for (const [prop, value] of kind.props ?? []) {
      const set = await runOp(ctx, cc, 'set_node_prop', { nodeType: 'renderer', nodeId: id, prop, value })
      if (!set.ok) return set
    }
    if (kind.hidden) {
      const hid = await runOp(ctx, cc, 'set_visible', { nodeId: id, nodeType: 'renderer', visible: false })
      if (!hid.ok) return hid
    }
  }
  return { ok: true, ids }
}

/** Whether a renderer is shown (its `visible`). */
export function isVisible(ctx: WorkerContext, sceneId: number, rendId: number): boolean {
  const props = getGenericProps(ctx, { sceneId, nodeId: rendId, nodeType: 'renderer' })
  return props.ok ? props.entries.find((e) => e.key === 'visible')?.value !== false : false
}

/** Whether an object is shown (its `visible`; `hide ... models` clears it). */
export function isObjectVisible(ctx: WorkerContext, sceneId: number, objUid: number): boolean {
  const props = getGenericProps(ctx, { sceneId, nodeId: objUid, nodeType: 'object' })
  return props.ok ? props.entries.find((e) => e.key === 'visible')?.value !== false : false
}

/** How a molecule's bases are drawn: as atoms, or by `chx:nuclbase` as slabs or a ladder. */
export type BaseMode = 'atoms' | 'slab' | 'ladder'

/** The base mode of a molecule, from its `chx:nuclbase` (shown, and its `base_type`). */
export function baseMode(ctx: WorkerContext, sceneId: number, ids: Map<string, number>): BaseMode {
  const id = ids.get(NUCL_BASE.name)
  if (id === undefined || !isVisible(ctx, sceneId, id)) return 'atoms'
  const props = getGenericProps(ctx, { sceneId, nodeId: id, nodeType: 'renderer' })
  return props.ok && props.entries.find((e) => e.key === 'base_type')?.value === 'basepair' ? 'ladder' : 'slab'
}

/**
 * The atoms of a molecule ChimeraX counts as displayed (its atom `display`
 * flag): what the shown atom renderers draw. Ribbons, tubes, base slabs and
 * surfaces are not atoms. `none` for a molecule the console never touched.
 * One definition for `@@display` and `save displayedOnly`.
 */
export function displayedAtoms(ctx: WorkerContext, sceneId: number, objUid: number): string {
  const owned = ownedOn(ctx, sceneId, objUid)
  let out = NONE
  for (const name of Object.values(ATOM_STYLES).map((k) => k.name)) {
    const id = owned.get(name)
    if (id === undefined || !isVisible(ctx, sceneId, id)) continue
    out = union(out, readSel(ctx, sceneId, id))
  }
  return out
}

/** The atom renderers' uids, by style. */
export function atomRenderers(ids: Map<string, number>): Record<AtomStyle, number> {
  return {
    stick: ids.get(ATOM_STYLES.stick.name) as number,
    ball: ids.get(ATOM_STYLES.ball.name) as number,
    sphere: ids.get(ATOM_STYLES.sphere.name) as number,
  }
}

/** The ribbon renderers' uids with their scopes. */
export function cartoonRenderers(ids: Map<string, number>): { id: number; scope: string }[] {
  return CARTOONS.map((k) => ({ id: ids.get(k.name) as number, scope: k.scope ?? '*' }))
}

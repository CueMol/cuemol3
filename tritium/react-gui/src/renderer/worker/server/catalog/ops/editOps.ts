/**
 * @file worker/server/catalog/ops/editOps.ts
 * @description GUI edits that had no command: resetting properties, the undo
 * data, residue numbers, atom labels, bonds and crystal symmetry. `EDIT_OPS`
 * also lists the ops of `rendererEditOps.ts`, `paintOps.ts` and
 * `exportOps.ts`, in the order the catalogue offers them.
 *
 * Each runs the service its dialog, context menu or panel commits through,
 * so a command leaves the same undo steps as the GUI. The agent gets them
 * through its toolsets.
 * Lists are numbered from 1, as the console's other lists are.
 */

import type { MolAnlManager } from '@cuemol/core/src/wrappers/MolAnlManager'
import type { MolAtom } from '@cuemol/core/src/wrappers/MolAtom'
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord'
import { getGenericProps } from '@renderer/worker/server/services/props/read'
import { NON_RESETTABLE_KEYS } from '@renderer/worker/shared/genericProps'
import { resetGenericProps } from '@renderer/worker/server/services/props/write'
import { clearUndoData } from '@renderer/worker/server/services/undo/undo'
import { changeResidueIndex } from '@renderer/worker/server/services/molops/changeResidueIndex'
import { setAtomLabel } from '@renderer/worker/server/services/navi/naviTool'
import { setAtomLabels } from '@renderer/worker/server/services/navi/atomLabels'
import { changeSymmetryInfo } from '@renderer/worker/server/services/molops/symmetryPanelOps'
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver'
import { withUndoTxn } from '@renderer/worker/server/services/withUndoTxn'
import { normalizeServiceResult } from '@renderer/worker/shared/serviceResult'
import { resolvePropPath } from '../refs'
import { NO_MOLCOORD, withReason } from '../errors'
import { defineOp } from '../op'
import { atoms, boolean, enumOf, integer, newName, objectId, optional, propPath, real, selection, string } from '../params'
import type { AtomSpec } from '../params'
import { atomList } from '../cmlFormat'
import { createGroup, genSurfaceObj, listInteractions, regenSurface, removeInteraction } from './rendererEditOps'
import { addPaintAt, colorByElepot, listPaint, movePaint, removePaint, setMultiGradNodesOp, updatePaint } from './paintOps'
import { exportSceneOp, recenterMap, showFullMap } from './exportOps'

// --- Properties and undo ---

export const resetProp = defineOp({
  name: 'reset_prop',
  description:
    'Put a property back to its default, named by its path as set_prop takes it ' +
    '(1crn/cartoon1.width, bgcolor). End the path in .* to reset every changed property of ' +
    'the node at once (Reset all in the inspector).',
  params: { path: propPath('The property, or node.* for all of them.') },
  mutates: true,
  coalesce: 'last',
  coalesceKey: ['path'],
  describe: (a) => `Reset ${a.path}`,
  expose: { tool: 'scene', console: true },
  group: 'properties',
  format: () => [],
  run(ctx, args, oc) {
    const target = resolvePropPath(ctx, oc.sceneId, args.path, oc.viewId)
    if (!target.ok) return { ok: false, error: target.error }
    const node = { sceneId: oc.sceneId, nodeId: target.nodeId, nodeType: target.nodeType }
    const props = getGenericProps(ctx, node)
    if (!props.ok) return { ok: false, error: withReason('The properties could not be read.', props) }
    let names = [target.prop]
    if (target.prop === '*') {
      // What Reset all in the inspector resets: `name` and `sel` are never among them.
      names = props.entries
        .filter((e) => !e.isContainer && !e.readonly && e.hasdefault && !e.isdefault && !NON_RESETTABLE_KEYS.has(e.key))
        .map((e) => e.key)
      if (names.length === 0) return { ok: true }
    } else {
      // Resetting a property with no default does nothing, so say so rather
      // than report a reset that did not happen (every View property is one).
      const entry = props.entries.find((e) => e.key === target.prop)
      if (!entry) return { ok: false, error: `This ${target.nodeType} has no property "${target.prop}".` }
      if (!entry.hasdefault) return { ok: false, error: `${args.path} has no default to reset to.` }
    }
    const res = resetGenericProps(ctx, { ...node, propNames: names })
    return res.ok ? { ok: true } : { ok: false, error: withReason(`${args.path} could not be reset (does it have a default?).`, res) }
  },
})

export const clearUndo = defineOp({
  name: 'clear_undo',
  description: 'Forget the scene\'s undo and redo history (Edit > Clear undo data). Cannot be undone.',
  params: {},
  mutates: false,
  expose: { tool: 'scene', console: true },
  group: 'edit',
  // It empties the undo stack, which cannot happen inside a transaction.
  outsideTxn: () => true,
  format: () => [],
  run(ctx, _args, oc) {
    const res = clearUndoData(ctx, { sceneId: oc.sceneId })
    return res.ok ? { ok: true } : { ok: false, error: withReason('The undo data could not be cleared.', res) }
  },
})

// --- MolCoord objects ---

export const changeResid = defineOp({
  name: 'renumber_residues',
  description:
    'Change residue numbers of a MolCoord object (Edit > Change residue number): shift them by a ' +
    'value, or number them from a value. renumber numbers consecutively instead of keeping ' +
    'the gaps.',
  params: {
    objId: objectId('Uid of the MolCoord object.', 'MolCoord'),
    mode: enumOf(['shift', 'start'], 'shift: add value to each number; start: the first becomes value.'),
    value: integer('The shift, or the first number.'),
    selection: optional(selection('Only these residues. Null changes them all.')),
    renumber: optional(boolean('Number consecutively, closing gaps. Null is false.')),
  },
  mutates: true,
  describe: (a, n) => (a.mode === 'shift' ? `Shift residue numbers of ${n('objId')} by ${a.value}` : `Number residues of ${n('objId')} from ${a.value}`),
  expose: { tool: 'molops', console: true },
  group: 'molecule',
  format: () => [],
  run(ctx, args, oc) {
    return normalizeServiceResult(changeResidueIndex(ctx, {
        sceneId: oc.sceneId,
        objId: args.objId,
        selStr: args.selection ?? '',
        bshift: args.mode === 'shift',
        value: args.value,
        renumber: args.renumber ?? false,
      }))
  },
})

/** The atom `spec` names in `mol`, or null. */
function atomOf(mol: MolCoord, spec: AtomSpec): MolAtom | null {
  try {
    return mol.getAtom(spec.chain, spec.resid, spec.atomName) as MolAtom | null
  } catch {
    return null
  }
}

/** The two atoms of a bond, or why not. */
function bondAtoms(ctx: Parameters<typeof getSceneOrNull>[0], sceneId: number, objId: number, specs: AtomSpec[]):
  { mol: MolCoord; a: MolAtom; b: MolAtom; scene: NonNullable<ReturnType<typeof getSceneOrNull>> } | { error: string } {
  if (specs.length !== 2) return { error: 'Give exactly two atoms, e.g. A.20.SG A.45.SG.' }
  const scene = getSceneOrNull(ctx, sceneId)
  const mol = scene?.getObject(objId) as MolCoord | null
  if (!scene || !mol) return { error: NO_MOLCOORD }
  const a = atomOf(mol, specs[0])
  const b = atomOf(mol, specs[1])
  if (!a || !b) return { error: 'An atom was not found; check the chain, residue and atom name.' }
  if (a.id === b.id) return { error: 'The two atoms are the same.' }
  return { mol, a, b, scene }
}

const BOND_ATOMS = 'The two atoms, chain.resid.atom each, e.g. A.20.SG A.45.SG.'

export const setAtomLabelOp = defineOp({
  name: 'set_atom_label',
  description: 'Show or hide the name label of one atom (a click with the navigate tool).',
  params: {
    objId: objectId('Uid of the MolCoord object.', 'MolCoord'),
    atoms: atoms('The atom, chain.resid.atom, e.g. A.20.CA.'),
    on: boolean('True shows the label, false hides it.'),
  },
  mutates: true,
  describe: (a, n) => `${a.on ? 'Label' : 'Unlabel'} ${atomList(a.atoms, ' ')} in ${n('objId')}`,
  expose: { tool: 'analysis', console: true },
  group: 'molecule',
  format: () => [],
  run(ctx, args, oc) {
    if (args.atoms.length !== 1) return { ok: false, error: 'Give exactly one atom, e.g. A.20.CA.' }
    const scene = getSceneOrNull(ctx, oc.sceneId)
    const mol = scene?.getObject(args.objId) as MolCoord | null
    if (!scene || !mol) return { ok: false, error: NO_MOLCOORD }
    const atom = atomOf(mol, args.atoms[0])
    if (!atom) return { ok: false, error: 'The atom was not found; check the chain, residue and atom name.' }
    try {
      withUndoTxn(scene, args.on ? 'Add atom label' : 'Remove atom label', () => setAtomLabel(mol, atom.id, args.on))
    } catch {
      return { ok: false, error: 'The label could not be changed.' }
    }
    return { ok: true }
  },
})

export const setAtomLabelsOp = defineOp({
  name: 'set_atom_labels',
  description: 'Label every atom of a selection with a format, or take their labels off (PyMOL\'s label).',
  params: {
    objId: objectId('Uid of the MolCoord object.', 'MolCoord'),
    selection: selection('The atoms to label.'),
    format: optional(string('Label format, e.g. "{resn}{resi}"; "" uses the renderer\'s default. Null takes the labels off.')),
    rendererName: optional(newName('Name of the name label renderer; made when the object has none. Null is the unnamed one the navigate tool uses.')),
  },
  mutates: true,
  describe: (a, n) => `${a.format === null ? 'Unlabel' : 'Label'} ${a.selection} in ${n('objId')}`,
  expose: { tool: 'analysis', console: true },
  group: 'molecule',
  format: () => [],
  run(ctx, args, oc) {
    return normalizeServiceResult(setAtomLabels(ctx, { sceneId: oc.sceneId, objId: args.objId, selection: args.selection, format: args.format, rendererName: args.rendererName ?? '' }))
  },
})

export const addBond = defineOp({
  name: 'add_bond',
  description: 'Add a bond between two atoms of a MolCoord object (the Add bond tool).',
  params: { objId: objectId('Uid of the MolCoord object.', 'MolCoord'), atoms: atoms(BOND_ATOMS) },
  mutates: true,
  describe: (a, n) => `Add bond ${atomList(a.atoms, ' - ')} in ${n('objId')}`,
  expose: { tool: 'molops', console: true },
  group: 'molecule',
  format: () => [],
  run(ctx, args, oc) {
    const found = bondAtoms(ctx, oc.sceneId, args.objId, args.atoms)
    if ('error' in found) return { ok: false, error: found.error }
    try {
      const mgr = ctx.svc.getService('MolAnlManager') as MolAnlManager
      withUndoTxn(found.scene, 'Add bond', () => { mgr.makeBond(found.mol, found.a.id, found.b.id) })
    } catch {
      return { ok: false, error: 'The bond could not be added.' }
    }
    return { ok: true }
  },
})

export const removeBond = defineOp({
  name: 'remove_bond',
  description: 'Remove the bond between two atoms of a MolCoord object.',
  params: { objId: objectId('Uid of the MolCoord object.', 'MolCoord'), atoms: atoms(BOND_ATOMS) },
  mutates: true,
  describe: (a, n) => `Remove bond ${atomList(a.atoms, ' - ')} in ${n('objId')}`,
  expose: { tool: 'molops', console: true },
  group: 'molecule',
  format: () => [],
  run(ctx, args, oc) {
    const found = bondAtoms(ctx, oc.sceneId, args.objId, args.atoms)
    if ('error' in found) return { ok: false, error: found.error }
    try {
      const mgr = ctx.svc.getService('MolAnlManager') as MolAnlManager
      withUndoTxn(found.scene, 'Remove bond(s)', () => { mgr.removeBond(found.mol, found.a.id, found.b.id) })
    } catch {
      return { ok: false, error: 'There is no bond to remove between those atoms.' }
    }
    return { ok: true }
  },
})

export const setSymmetry = defineOp({
  name: 'set_symmetry',
  description: 'Set the crystal symmetry of a MolCoord object: the unit cell and the space group number.',
  params: {
    objId: objectId('Uid of the MolCoord object.', 'MolCoord'),
    a: real('Cell a, in angstroms.'),
    b: real('Cell b, in angstroms.'),
    c: real('Cell c, in angstroms.'),
    alpha: real('Cell alpha, in degrees.'),
    beta: real('Cell beta, in degrees.'),
    gamma: real('Cell gamma, in degrees.'),
    spaceGroup: integer('Space group number, e.g. 19 for P 21 21 21.'),
  },
  mutates: true,
  describe: (a, n) => `Set symmetry of ${n('objId')}${a.spaceGroup !== null ? `: space group ${a.spaceGroup}` : ''}`,
  expose: { tool: 'xtal', console: true },
  group: 'molecule',
  format: () => [],
  run(ctx, args, oc) {
    return normalizeServiceResult(changeSymmetryInfo(ctx, {
        sceneId: oc.sceneId, objId: args.objId,
        a: args.a, b: args.b, c: args.c, alpha: args.alpha, beta: args.beta, gamma: args.gamma,
        nsg: args.spaceGroup,
      }))
  },
})

export const EDIT_OPS = [
  resetProp, clearUndo, changeResid, addBond, removeBond, setAtomLabelOp, setAtomLabelsOp, setSymmetry,
  createGroup, genSurfaceObj, regenSurface, listInteractions, removeInteraction,
  listPaint, updatePaint, addPaintAt, removePaint, setMultiGradNodesOp, movePaint, colorByElepot, recenterMap, showFullMap, exportSceneOp,
]

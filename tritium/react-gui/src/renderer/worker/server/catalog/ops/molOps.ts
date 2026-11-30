/**
 * @file worker/server/catalog/ops/molOps.ts
 * @description Ops that change a MolCoord object or derive a new object from one:
 * superposition, molecular surfaces, editing atoms and chains, secondary
 * structure, crystal symmetry, and named selections.
 */

import { superposeMol } from '@renderer/worker/server/services/molops/superposeMol'
import { makeMolSurf, proposeMolSurfName } from '@renderer/worker/server/services/molops/makeMolSurf'
import { deleteMolAtoms } from '@renderer/worker/server/services/molops/deleteMolAtoms'
import { changeChainName } from '@renderer/worker/server/services/molops/changeChainName'
import { mergeMol } from '@renderer/worker/server/services/molops/mergeMol'
import { reassignProt2ndry } from '@renderer/worker/server/services/molops/reassignProt2ndry'
import { showSymmRenderer, showUnitCellRenderer } from '@renderer/worker/server/services/molops/symmetryPanelOps'
import { copyMolByMatrix, matrixOf } from '@renderer/worker/server/services/molops/createSymmMol'
import { LOAD_RENDERER_PARAMS } from '../fileLoad'
import { findOrCreateSceneSet, setStyleSetSelection } from '@renderer/worker/server/services/style/styleSetEdit'
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver'
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel'
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord'
import type { MolSelection } from '@cuemol/core/src/wrappers/MolSelection'
import type { SymmOpManager } from '@cuemol/core/src/wrappers/SymmOpManager'
import { withUndoTxn } from '@renderer/worker/server/services/withUndoTxn'
import { DEFAULT_SCENE_STYLE_SET } from '@renderer/worker/server/services/select/saveSelDef'
import { normalizeServiceResult } from '@renderer/worker/shared/serviceResult'
import { DEFAULT_SUPERPOSE_ALGO, USALIGN_PIVOTS } from '@renderer/worker/shared/superposeTypes'
import type { SuperposeStats } from '@renderer/worker/shared/superposeTypes'
import { failedWith, NO_OBJECT } from '../errors'
import { defineOp } from '../op'
import type { OpOutcome } from '../op'
import { boolean, enumOf, objectId, optional, real, rendererType, selection, string } from '../params'

/** The renderer arguments of a load, without a map's centring. */
const { mapCenterPolicy: _mapCenter, ...LOAD_RENDERER_PARAMS_NO_MAP } = LOAD_RENDERER_PARAMS
void _mapCenter

/** The GUI dialog's defaults (`MakeMolSurfDialog`). */
const SURF_DENSITY = 2
const SURF_PROBE = 1.4

/** Secondary structure kinds, in `MolAnlManager.setProt2ndry` order. */
const SEC_TYPES = ['coil', 'strand', 'helix', 'helix310', 'helixpi'] as const

/** The line `superpose` prints: how well the two fit, in the algorithm's own terms. */
export function superposeStatsLine(s: SuperposeStats): string {
  const over = s.algo === 'LSQ' ? `${s.nalgn} atoms` : `${s.nalgn} residues`
  let line = `${s.algo}: RMSD ${s.rmsd.toFixed(2)} A over ${over}`
  if (s.tm_ref !== undefined && s.tm_mov !== undefined) {
    line += `, TM-score ${s.tm_ref.toFixed(3)} (ref) / ${s.tm_mov.toFixed(3)} (mov)`
  }
  if (s.seqid !== undefined) line += `, seq id ${Math.round(s.seqid * 100)}%`
  if (s.rotation >= 0) line += `, rotated ${s.rotation.toFixed(1)} deg`
  return line
}

export const superpose = defineOp({
  name: 'superpose',
  description:
    'Move one MolCoord object onto another by superposing selected atoms. USalign (the default) finds ' +
    'the structural alignment itself and handles proteins and nucleic acids (RNA/DNA); SSM matches by ' +
    'secondary structure (proteins only); LSQ fits the selected atoms in order, so the ' +
    'two selections must pair up atom for atom (e.g. the same residues\' CA atoms). The moving ' +
    'object\'s coordinates change. Returns the fit: RMSD, the aligned residues (atoms for LSQ), the ' +
    'rotation and, for USalign, the TM-scores.',
  params: {
    movId: objectId('Uid of the MolCoord object to move.', 'MolCoord'),
    refId: objectId('Uid of the reference MolCoord object, which stays put.', 'MolCoord'),
    movSel: optional(selection('Atoms of the moving object to fit. Null uses all (USalign, SSM) or CA atoms (LSQ).')),
    refSel: optional(selection('Atoms of the reference to fit. Null as movSel.')),
    algo: optional(enumOf(['USalign', 'SSM', 'LSQ'], 'USalign (default), SSM or LSQ.')),
    pivot: optional(
      enumOf(
        USALIGN_PIVOTS,
        "USalign only: the atom that represents each residue. Null or auto uses CA for amino acids and C3' for nucleotides.",
      ),
    ),
    keepAsProperty: optional(
      boolean('True keeps the fit as the object\'s transform (xformMat) and leaves the coordinates; null or false moves the coordinates.'),
    ),
    recenter: optional(boolean('True fits the view to the fitted atoms of the moving object afterwards; null or false leaves the view.')),
  },
  mutates: true,
  describe: (_a, n) => `Superpose ${n('movId')} onto ${n('refId')}`,
  expose: { tool: 'molops', console: true },
  group: 'molecule',
  format: (data) => (data && typeof data === 'object' && 'rmsd' in data ? [superposeStatsLine(data as SuperposeStats)] : []),
  async run(ctx, args, oc) {
    const algo = args.algo ?? DEFAULT_SUPERPOSE_ALGO
    const dflt = algo === 'LSQ' ? 'name CA' : '*'
    const res = await superposeMol(ctx, {
      sceneId: oc.sceneId,
      viewId: oc.viewId,
      algo,
      pivot: args.pivot ?? undefined,
      refObjId: args.refId,
      refSel: args.refSel ?? dflt,
      movObjId: args.movId,
      movSel: args.movSel ?? dflt,
      useprop: args.keepAsProperty ?? false,
      autoRecenter: args.recenter === true,
    })
    // A failure must stay a failure (CLI and MCP read ok); only a success
    // carries the statistics.
    const norm = normalizeServiceResult(res, 'The superposition failed. Check the ids and selections.')
    if (!norm.ok) return norm
    return res.stats ? { ok: true, data: res.stats } : { ok: true }
  },
})

export const makeSurface = defineOp({
  name: 'create_surface',
  description:
    'Compute the molecular (solvent excluded) surface of a MolCoord object, or of a selection of it, as ' +
    'a new surface object with a renderer. Returns the new object\'s uid.',
  params: {
    objId: objectId('Uid of the MolCoord object.', 'MolCoord'),
    selection: optional(selection('Only these atoms. Null uses the whole object.')),
    name: optional(string('Name for the surface object. Null picks an unused one.')),
    probeRadius: optional(real(`Probe radius in angstroms. Null uses ${SURF_PROBE}.`)),
    density: optional(real(`Points per angstrom. Null uses ${SURF_DENSITY}; higher is finer and slower.`)),
    backend: optional(enumOf(['auto', 'meshms', 'ball'], 'Surface algorithm. Null or auto lets CueMol choose.')),
  },
  mutates: true,
  describe: (a, n) => `Make surface${a.name !== null ? ` ${a.name}` : ''} of ${n('objId')}`,
  expose: { tool: 'molops', console: true },
  group: 'surfaces',
  run(ctx, args, oc) {
    const name = args.name ?? proposeMolSurfName(ctx, { sceneId: oc.sceneId, objId: args.objId }).name
    const res = makeMolSurf(ctx, {
      sceneId: oc.sceneId,
      objId: args.objId,
      selStr: args.selection ?? '',
      surfName: name,
      density: args.density ?? SURF_DENSITY,
      probeRadius: args.probeRadius ?? SURF_PROBE,
      ...(args.backend !== null ? { backend: args.backend } : {}),
    })
    if (!res.ok) return failedWith(res, 'The surface could not be made.')
    return { ok: true, data: { objectId: res.newObjId, name: res.newObjName } }
  },
})

export const deleteAtoms = defineOp({
  name: 'delete_atoms',
  description: 'Delete the atoms a selection matches from a MolCoord object. Undoable, but only use it when the user asked to remove atoms.',
  params: {
    objId: objectId('Uid of the MolCoord object.', 'MolCoord'),
    selection: selection('The atoms to delete, e.g. resn HOH.'),
  },
  mutates: true,
  describe: (a, n) => `Delete ${a.selection} from ${n('objId')}`,
  expose: { tool: 'molops', console: true },
  group: 'molecule',
  run(ctx, args, oc) {
    if (args.selection.trim() === '') return { ok: false, error: 'Give a selection; it would delete every atom.' }
    return normalizeServiceResult(
      deleteMolAtoms(ctx, { sceneId: oc.sceneId, objId: args.objId, selStr: args.selection }),
      'The atoms could not be deleted.',
    )
  },
})

export const renameChain = defineOp({
  name: 'rename_chain',
  description: 'Change the chain name of the atoms a selection matches (e.g. a whole chain).',
  params: {
    objId: objectId('Uid of the MolCoord object.', 'MolCoord'),
    selection: selection('The atoms to rename, e.g. chain A.'),
    chain: string('The new chain name.'),
  },
  mutates: true,
  describe: (a, n) => `Rename chain of ${a.selection} in ${n('objId')} to ${a.chain}`,
  expose: { tool: 'molops', console: true },
  group: 'molecule',
  run(ctx, args, oc) {
    return normalizeServiceResult(
      changeChainName(ctx, { sceneId: oc.sceneId, objId: args.objId, selStr: args.selection, chainName: args.chain }),
      'The chain could not be renamed.',
    )
  },
})

export const mergeMolecules = defineOp({
  name: 'merge_molecules',
  description:
    'Move (or copy) the atoms a selection matches from one MolCoord object into another, e.g. a ' +
    'ligand into the protein it binds.',
  params: {
    fromId: objectId('Uid of the MolCoord object the atoms come from.', 'MolCoord'),
    toId: objectId('Uid of the MolCoord object they go into.', 'MolCoord'),
    selection: optional(selection('Which atoms. Null takes all of them.')),
    copy: optional(boolean('True copies and leaves the source as it is; false (default) moves.')),
  },
  mutates: true,
  describe: (a, n) => `${a.copy ? 'Copy' : 'Move'} ${a.selection} of ${n('fromId')} into ${n('toId')}`,
  expose: { tool: 'molops', console: true },
  group: 'molecule',
  run(ctx, args, oc) {
    return normalizeServiceResult(
      mergeMol(ctx, {
        sceneId: oc.sceneId,
        fromObjId: args.fromId,
        toObjId: args.toId,
        selStr: args.selection ?? '*',
        copy: args.copy ?? false,
      }),
      'The atoms could not be merged.',
    )
  },
})

export const setSecondaryStructure = defineOp({
  name: 'set_secondary_structure',
  description:
    'Recompute a protein\'s secondary structure from its coordinates (no selection given), or ' +
    'assign one type to the residues a selection matches.',
  params: {
    objId: objectId('Uid of the MolCoord object.', 'MolCoord'),
    selection: optional(selection('Residues to assign. Null recomputes the whole object.')),
    type: optional(enumOf(SEC_TYPES, 'With a selection: the type to assign.')),
    ignoreBulge: optional(boolean('Recomputing: ignore beta bulges. Null is false.')),
    helixGapAngle: optional(real('Recomputing: fill gaps in a helix up to this angle in degrees (the dialog offers 120). Null or 0 does not fill.')),
  },
  mutates: true,
  describe: (a, n) => (a.type === null ? `Recompute secondary structure of ${n('objId')}` : `Set ${a.selection ?? 'all'} of ${n('objId')} to ${a.type}`),
  expose: { tool: 'molops', console: true },
  group: 'molecule',
  run(ctx, args, oc) {
    if (args.selection === null) {
      return normalizeServiceResult(
        reassignProt2ndry(ctx, {
          sceneId: oc.sceneId,
          objId: args.objId,
          mode: 'recalc',
          ...(args.ignoreBulge !== null ? { ignBulge: args.ignoreBulge } : {}),
          ...(args.helixGapAngle !== null ? { helixGapAngle: args.helixGapAngle } : {}),
        }),
        'The secondary structure could not be computed.',
      )
    }
    if (args.type === null) return { ok: false, error: 'With a selection, give the type to assign.' }
    return normalizeServiceResult(
      reassignProt2ndry(ctx, {
        sceneId: oc.sceneId,
        objId: args.objId,
        mode: 'assign',
        selStr: args.selection,
        secType: SEC_TYPES.indexOf(args.type),
      }),
      'The secondary structure could not be assigned.',
    )
  },
})

export const showSymmetry = defineOp({
  name: 'show_symmetry',
  description:
    'For a crystal structure: draw its symmetry mates within a distance of the view centre, ' +
    'or fill the unit cell, and optionally the unit cell box.',
  params: {
    objId: objectId('Uid of the MolCoord object (it must carry crystal information).', 'MolCoord'),
    extent: optional(real('Draw mates within this many angstroms. Null fills the unit cell.')),
    unitCell: optional(boolean('True also draws the unit cell box.')),
  },
  mutates: true,
  describe: (a, n) => (a.extent === null ? `Show symmetry mates of ${n('objId')} in the unit cell` : `Show symmetry mates of ${n('objId')} within ${a.extent} A`),
  expose: { tool: 'xtal', console: true },
  group: 'molecule',
  run(ctx, args, oc) {
    const res = showSymmRenderer(ctx, {
      sceneId: oc.sceneId,
      objId: args.objId,
      viewId: oc.viewId,
      extent: args.extent ?? 'unitcell',
    })
    const norm = normalizeServiceResult(res, 'Symmetry could not be shown; does the object have crystal information?')
    if (!norm.ok || !args.unitCell) return norm
    return normalizeServiceResult(showUnitCellRenderer(ctx, { sceneId: oc.sceneId, objId: args.objId }), 'The unit cell could not be drawn.')
  },
})

export const createSymmetryCopy = defineOp({
  name: 'create_symmetry_copy',
  description:
    'Copy a MolCoord object as a new object moved by a 4x4 matrix (a symmetry mate made a real ' +
    'object, from the 3D view\'s Create SYMM mol), drawn with one renderer.',
  params: {
    objId: objectId('Uid of the MolCoord object to copy.', 'MolCoord'),
    matrix: string('The 4x4 transform, 16 numbers row by row.'),
    name: string('Name of the new object.'),
    rendererType: optional(rendererType('Renderer to draw it with. Null uses simple.')),
    selection: optional(selection('Draw only this selection. Null draws everything.')),
    ...LOAD_RENDERER_PARAMS_NO_MAP,
    centerView: optional(boolean('True centres the view on the new object. Null or false leaves the view.')),
  },
  mutates: true,
  describe: (a, n) => `Copy ${n('objId')} as ${a.name}`,
  expose: { tool: false, console: true, mcp: true },
  group: 'molecule',
  run(ctx, args, oc) {
    const matrix = matrixOf(ctx, args.matrix)
    if (!matrix) return { ok: false, error: 'matrix must be 16 numbers.' }
    const type = args.rendererType ?? 'simple'
    const res = copyMolByMatrix(ctx, {
      sceneId: oc.sceneId,
      objId: args.objId,
      matrix,
      objName: args.name,
      rendOpts: {
        objectName: args.name,
        rendererType: type,
        rendererName: args.rendererName ?? `${type}1`,
        selectionEnabled: args.selection !== null,
        selection: args.selection ?? '*',
        centerView: args.centerView ?? false,
        mapCenterPolicy: 'auto',
        ...(args.preset !== null ? { presetName: args.preset } : {}),
      },
    })
    return res.ok ? { ok: true, data: { objectId: res.newObjId, name: res.newObjName } } : { ok: false, error: res.error ?? 'The copy could not be made.' }
  },
})

/** One symmetry mate `get_symmetry_mates` returns. */
export interface SymmetryMate {
  /** Index of the space group's operator (0 is the identity). */
  op: number
  /** Lattice translation added to the operator, in cells. */
  t: [number, number, number]
  /** The Cartesian 4x4 transform onto the mate, 16 numbers row by row (`create_symmetry_copy`'s form). */
  matrix: string
}

export const getSymmetryMates = defineOp({
  name: 'get_symmetry_mates',
  description:
    'For a crystal structure: the symmetry mates (operator and lattice translation) with an atom within ' +
    'a distance of the selected atoms, each with the transform that moves the molecule onto it.',
  params: {
    objId: objectId('Uid of the MolCoord object (it must carry crystal information).', 'MolCoord'),
    selection: selection('The atoms the mates must come near. Empty for all.'),
    cutoff: real('Distance in angstroms.'),
  },
  mutates: false,
  describe: (a, n) => `Find symmetry mates of ${n('objId')} within ${a.cutoff} A`,
  expose: { tool: false, console: false },
  group: 'molecule',
  run(ctx, args): OpOutcome {
    const mgr = ctx.svc.getService('SymmOpManager') as SymmOpManager | null
    if (!mgr) return { ok: false, error: 'Symmetry operators are not available.' }
    try {
      const raw = JSON.parse(mgr.findMatesJSON(args.objId, args.selection.trim(), args.cutoff)) as Array<{
        op: number
        t: [number, number, number]
        mat: number[]
      }>
      const mates: SymmetryMate[] = raw.map((m) => ({ op: m.op, t: m.t, matrix: m.mat.join(' ') }))
      return { ok: true, data: { mates } }
    } catch (e) {
      return { ok: false, error: `No symmetry mates: ${String(e).replace(/^Error: /, '')}` }
    }
  },
})

export const moveAtoms = defineOp({
  name: 'move_atoms',
  description: 'Move every atom of a MolCoord object by a 4x4 matrix.',
  params: {
    objId: objectId('Uid of the MolCoord object.', 'MolCoord'),
    matrix: string('The 4x4 transform, 16 numbers row by row.'),
  },
  mutates: true,
  describe: (_a, n) => `Move the atoms of ${n('objId')}`,
  expose: { tool: false, console: false },
  group: 'molecule',
  run(ctx, args, oc): OpOutcome {
    const scene = getSceneOrNull(ctx, oc.sceneId)
    const mol = scene?.getObject(args.objId) as unknown as MolCoord | null
    if (!mol) return { ok: false, error: NO_OBJECT }
    const matrix = matrixOf(ctx, args.matrix)
    if (!matrix) return { ok: false, error: 'matrix must be 16 numbers.' }
    const sel = makeSel(ctx, '*', oc.sceneId)
    if (!sel) return { ok: false, error: 'The atoms could not be selected.' }
    try {
      mol.xformByMat(matrix, sel as unknown as MolSelection)
    } catch (e) {
      return { ok: false, error: String(e).replace(/^Error: /, '') }
    }
    return { ok: true }
  },
})

/** The models of a molecule read with loadModel, and the chains each has. */
export interface MoleculeModel {
  /** Model number; 1 is the first model of the file. */
  model: number
  /** Chain names as the molecule has them (a later model's carry its number: `02_A`). */
  chains: string[]
  /** The same chains as the file names them (`A`). */
  names: string[]
}

/** How a reader writes a later model's chain (C++ `MolCoord::encodeModelInChain`: `%02d_<chain>`). */
const MODEL_CHAIN_RE = /^(\d{2,})_(.*)$/

export const getModels = defineOp({
  name: 'get_models',
  description:
    'The models of a MolCoord object read with every model of a multi-model file (loadModel), ' +
    'each with its chains.',
  params: { objId: objectId('Uid of the MolCoord object.', 'MolCoord') },
  mutates: false,
  describe: (_a, n) => `List the models of ${n('objId')}`,
  expose: { tool: false, console: false },
  group: 'molecule',
  run(ctx, args, oc): OpOutcome {
    const mol = getSceneOrNull(ctx, oc.sceneId)?.getObject(args.objId) as unknown as MolCoord | null
    if (!mol || typeof (mol as unknown as { getChainsJSON?: unknown }).getChainsJSON !== 'function') {
      return { ok: false, error: NO_OBJECT }
    }
    const byModel = new Map<number, MoleculeModel>()
    for (const chain of JSON.parse(mol.getChainsJSON()) as string[]) {
      const m = MODEL_CHAIN_RE.exec(chain)
      const model = m ? Number(m[1]) : 1
      const entry = byModel.get(model) ?? { model, chains: [], names: [] }
      entry.chains.push(chain)
      entry.names.push(m ? m[2] : chain)
      byModel.set(model, entry)
    }
    const models = [...byModel.values()].sort((a, b) => a.model - b.model)
    return { ok: true, data: { models } }
  },
})

export const showUnitCell = defineOp({
  name: 'show_unit_cell',
  description: 'For a crystal structure or map: draw its unit cell box (no symmetry mates). Does nothing when it is drawn already.',
  params: { objId: objectId('Uid of the object (it must carry crystal information).') },
  mutates: true,
  describe: (_a, n) => `Show the unit cell of ${n('objId')}`,
  expose: { tool: false, console: true, mcp: true },
  group: 'molecule',
  run(ctx, args, oc) {
    return normalizeServiceResult(showUnitCellRenderer(ctx, { sceneId: oc.sceneId, objId: args.objId }), 'The unit cell could not be drawn.')
  },
})

export const saveSelection = defineOp({
  name: 'define_selection',
  description:
    'Give a selection expression a name, usable in any later selection (and listed by ' +
    'get_scene_state). The name stands for the expression, re-evaluated each time it is used.',
  params: {
    name: string('The name, e.g. site1.'),
    selection: selection('The expression it stands for.'),
    styleSet: optional(
      string(
        "Name of the style set to keep it in (the scene's own before a global one; made in the scene when there is none). " +
          'Null uses the set named "default".',
      ),
    ),
  },
  mutates: true,
  describe: (a) => `Define selection ${a.name}`,
  expose: { tool: 'selection', console: true },
  group: 'selections',
  aliases: [{ name: 'define', summary: 'Name a selection: define site1, resid 10:20' }],
  run(ctx, args, oc): OpOutcome {
    const scene = getSceneOrNull(ctx, oc.sceneId)
    if (!scene) return { ok: false, error: 'The scene could not be read.' }
    const setName = args.styleSet ?? DEFAULT_SCENE_STYLE_SET
    let res: OpOutcome = { ok: false, error: `No single style set named "${setName}", and none could be made.` }
    withUndoTxn(scene, 'Define named selection', () => {
      const set = findOrCreateSceneSet(ctx, oc.sceneId, setName)
      if (set === null) return
      const done = setStyleSetSelection(ctx, { sceneId: oc.sceneId, styleSetId: set.styleSetId, name: args.name, value: args.selection.trim() })
      res = done.ok ? { ok: true } : { ok: false, error: `The selection could not be kept in ${setName} (is it read only?).` }
    })
    return res
  },
})

export const MOL_OPS = [
  superpose,
  makeSurface,
  deleteAtoms,
  renameChain,
  mergeMolecules,
  setSecondaryStructure,
  showSymmetry,
  showUnitCell,
  createSymmetryCopy,
  getSymmetryMates,
  moveAtoms,
  getModels,
  saveSelection,
]

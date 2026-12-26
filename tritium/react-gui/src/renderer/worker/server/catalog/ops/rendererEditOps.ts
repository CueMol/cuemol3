/**
 * @file worker/server/catalog/ops/rendererEditOps.ts
 * @description Renderer groups, surfaces made from a renderer and the interaction list, as
 * ops (`editOps.ts` lists them in `EDIT_OPS`).
 *
 * Each runs the service its dialog, context menu or panel commits through,
 * so a command leaves the same undo steps as the GUI.
 * Lists are numbered from 1, as the console's other lists are.
 */

import { createRendererGroup } from '@renderer/worker/server/services/rend/createRendererGroup'
import { generateRendererSurfObj } from '@renderer/worker/server/services/rend/generateRendererSurfObj'
import { getMolSurfRegenInfo, regenMolSurf } from '@renderer/worker/server/services/molops/regenMolSurf'
import { listAtomIntrDefs, removeAtomIntrDefs } from '@renderer/worker/server/services/rend/atomIntrEdit'
import { normalizeServiceResult } from '@renderer/worker/shared/serviceResult'
import { numbered, pickByNumber } from '@renderer/worker/shared/numbered'
import { withReason } from '../errors'
import { defineOp } from '../op'
import { enumOf, integer, newName, objectId, optional, real, rendererId } from '../params'

// --- Renderers and surfaces ---

export const createGroup = defineOp({
  name: 'create_group',
  description: 'Make an empty renderer group on an object, to gather its renderers (New Group in the scene tree).',
  params: {
    objId: objectId('Uid of the object.'),
    name: optional(newName('Name of the group. Null picks group1, group2, ...')),
  },
  mutates: true,
  describe: (a, n) => `New group${a.name !== null ? ` ${a.name}` : ''} in ${n('objId')}`,
  expose: { tool: 'scene', console: true },
  group: 'renderers',
  run(ctx, args, oc) {
    const res = createRendererGroup(ctx, { sceneId: oc.sceneId, objId: args.objId, name: args.name ?? undefined })
    if (!res.ok) return { ok: false, error: 'The group could not be made (is the name taken?).' }
    return { ok: true, data: { rendererId: res.newRendId, name: res.newName } }
  },
})

export const genSurfaceObj = defineOp({
  name: 'create_surface_from_map',
  description: 'Turn the contour surface of a density map (an isosurf renderer) into a surface object of its own (Generate surface obj).',
  params: { rendId: rendererId('Uid of the isosurf renderer.') },
  mutates: true,
  describe: (_a, n) => `Make a surface object from ${n('rendId')}`,
  expose: { tool: 'map', console: true },
  group: 'maps',
  run(ctx, args, oc) {
    const res = generateRendererSurfObj(ctx, { sceneId: oc.sceneId, rendId: args.rendId })
    if (!res.ok) return { ok: false, error: 'Only a map contour drawn as a surface (an isosurf renderer) can make a surface object.' }
    return { ok: true, data: { objectId: res.newObjId, name: res.newObjName } }
  },
})

export const regenSurface = defineOp({
  name: 'recalc_surface',
  description: 'Compute a molecular surface object again from its molecule, optionally at another density.',
  params: {
    surfId: objectId('Uid of the surface object.'),
    density: optional(real('Points per angstrom. Null keeps the current density.')),
    backend: optional(enumOf(['auto', 'meshms', 'ball'], 'Surface algorithm. Null or auto lets CueMol choose.')),
  },
  mutates: true,
  describe: (_a, n) => `Recompute surface ${n('surfId')}`,
  expose: { tool: 'tools', console: true },
  group: 'surfaces',
  format: () => [],
  run(ctx, args, oc) {
    const info = getMolSurfRegenInfo(ctx, { sceneId: oc.sceneId, objId: args.surfId })
    if (!info.ok || !info.canRegen) {
      return { ok: false, error: info.ok && !info.origMolFound ? `Its MolCoord object (${info.origMol}) is not in the scene.` : 'This object cannot be regenerated.' }
    }
    return normalizeServiceResult(regenMolSurf(ctx, {
        sceneId: oc.sceneId,
        objId: args.surfId,
        density: args.density ?? info.density,
        ...(args.backend !== null ? { backend: args.backend } : {}),
      }))
  },
})

const INTR_MODES: Record<number, string> = { 1: 'distance', 2: 'angle', 3: 'torsion' }

export const listInteractions = defineOp({
  name: 'list_interactions',
  description: 'List the distances, angles and torsions an interaction renderer draws, numbered from 1.',
  params: { rendId: rendererId('Uid of the interaction renderer.') },
  mutates: false,
  expose: { tool: 'analysis', console: true },
  group: 'analysis',
  format: (data) => (data as { entries: { number: number; mode: string; atoms: string[] }[] }).entries.map((e) => `${e.number}  ${e.mode}  ${e.atoms.join('  ')}`),
  run(ctx, args, oc) {
    const res = listAtomIntrDefs(ctx, { sceneId: oc.sceneId, rendId: args.rendId })
    if (!res.ok) return { ok: false, error: 'That is not an interaction renderer.' }
    return { ok: true, data: { entries: numbered(res.entries.map((e) => ({ mode: INTR_MODES[e.mode] ?? String(e.mode), atoms: e.atoms }))) } }
  },
})

export const removeInteraction = defineOp({
  name: 'remove_interaction',
  description: 'Remove one distance, angle or torsion from an interaction renderer, by its number in list_interactions.',
  params: {
    rendId: rendererId('Uid of the interaction renderer.'),
    number: integer('Its number in list_interactions (from 1).'),
  },
  mutates: true,
  describe: (a, n) => `Remove interaction ${a.number} from ${n('rendId')}`,
  expose: { tool: 'analysis', console: true },
  group: 'analysis',
  format: () => [],
  run(ctx, args, oc) {
    const list = listAtomIntrDefs(ctx, { sceneId: oc.sceneId, rendId: args.rendId })
    if (!list.ok) return { ok: false, error: 'That is not an interaction renderer.' }
    const entry = pickByNumber(list.entries, args.number, 'interaction', 'list_interactions')
    if (typeof entry === 'string') return { ok: false, error: entry }
    const res = removeAtomIntrDefs(ctx, { sceneId: oc.sceneId, rendId: args.rendId, ids: [entry.id] })
    return res.ok ? { ok: true } : { ok: false, error: withReason('The interaction could not be removed.', res) }
  },
})

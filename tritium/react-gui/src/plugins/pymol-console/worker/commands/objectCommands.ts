/**
 * @file plugins/pymol-console/worker/commands/objectCommands.ts
 * @description Showing, hiding and listing whole objects.
 *
 * PyMOL's `enable` / `disable` toggle an object's visibility, which is what
 * CueMol's scene tree calls a node's `visible` flag. The representation-level
 * `show` / `hide` are a different thing (they take a selection) and are not
 * part of this phase.
 */

import { getSceneTree } from '@renderer/worker/server/services/sceneTree/sceneTree'
import { getSelDefs } from '@renderer/worker/server/services/select/getSelDefs'
import type { PymCommand } from './types'
import { formatNameList, isDefaulted, resolveObjects, resolveRenderers, setVisible, toBoolean } from './helpers'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import { matchNamedSelections, showNamedSelection } from './namedSelections'
import { setScopedSelection } from './scopedSelections'

/** sceneId -> group name -> member object uids (`group`). */
const groups = new Map<number, Map<string, number[]>>()

/** Build `enable` and `disable` from the one thing that differs. */
function visibilityCommand(name: string, visible: boolean): PymCommand {
  const cmd: PymCommand = {
    name,
    params: [
      { name: 'name', default: 'all' },
      ...(visible ? [{ name: 'parents', default: '0' }] : []),
    ],
    mode: 'strict',
    mutates: true,
    summary: visible
      ? 'Show objects or renderers, or show a named selection.'
      : 'Hide objects or renderers, or hide a named selection.',
    completions: [{ source: 'objects', description: 'object', suffix: ' ' }],
    async run(ctx, args, cc) {
      if (visible && !isDefaulted(args.parents, '0')) {
        cc.warn(`${name}: parents is ignored (not supported)`)
      }
      // PyMOL takes several names separated by spaces (`disable 1oky 1t46`).
      const words = args.name.trim().split(/\s+/)
      if (words.length > 1) {
        const missing: string[] = []
        for (const w of words) {
          const res = await cmd.run(ctx, { ...args, name: w }, cc)
          if (!res.ok) missing.push(w)
        }
        if (missing.length === words.length) return { ok: false, error: `Error: nothing named ${missing.map((m) => `"${m}"`).join(', ')} in the scene` }
        if (missing.length > 0) cc.warn(`${name}: nothing named ${missing.map((m) => `"${m}"`).join(', ')}`)
        return { ok: true }
      }
      const members = groups.get(cc.sceneId)?.get(args.name.trim())
      const hits = members
        ? resolveObjects(ctx, cc.sceneId, 'all').filter((o) => members.includes(o.uid))
        : resolveObjects(ctx, cc.sceneId, args.name)
      if (hits.length === 0) {
        // A renderer by name (an isomesh, a distance), as delete takes it,
        // then a named selection, whose atoms PyMOL shows or hides.
        const rends = resolveRenderers(ctx, cc.sceneId, args.name)
        for (const rend of rends) {
          await setVisible(ctx, cc, rend.rendId, 'renderer', visible)
        }
        if (rends.length > 0) return { ok: true }
        const sels = matchNamedSelections(ctx, cc.sceneId, args.name)
        for (const sel of sels) await showNamedSelection(ctx, cc, sel, visible)
        if (sels.length > 0) return { ok: true }
        return { ok: false, error: `Error: nothing named "${args.name}" in the scene` }
      }
      for (const obj of hits) {
        if (!(await setVisible(ctx, cc, obj.uid, 'object', visible))) return { ok: false, error: `Error: could not ${name} "${obj.name}"` }
      }
      return { ok: true }
    },
  }
  return cmd
}

/** The uids of the objects the scene tree shows as hidden. */
function hiddenObjectIds(ctx: WorkerContext, sceneId: number): Set<number> {
  const tree = getSceneTree(ctx, { sceneId })
  if (!tree.ok || !tree.tree) return new Set()
  return new Set(tree.tree.children.filter((c) => c.type === 'object' && !c.visible).map((c) => c.id))
}

/** PyMOL's `get_names` types, as what this console can answer with. */
const OBJECT_TYPES = new Set([
  'objects',
  'public_objects',
  'nongroup_objects',
  'public_nongroup_objects',
])
const SELECTION_TYPES = new Set(['selections', 'public_selections'])
const BOTH_TYPES = new Set(['all', 'public'])

const getNames: PymCommand = {
  name: 'get_names',
  params: [
    { name: 'type', default: 'public_objects' },
    { name: 'enabled_only', default: '0' },
    { name: 'selection', default: '' },
  ],
  mode: 'strict',
  mutates: false,
  summary: 'List object and selection names.',
  run(ctx, args, cc) {
    const enabledOnly = toBoolean(args.enabled_only)
    if (enabledOnly === null) return { ok: false, error: `Error: enabled_only must be 0 or 1: "${args.enabled_only}"` }
    if (!isDefaulted(args.selection, '')) {
      cc.warn('get_names: selection is ignored (not supported)')
    }
    const type = args.type.trim()
    const wantObjects = OBJECT_TYPES.has(type) || BOTH_TYPES.has(type)
    const wantSelections = SELECTION_TYPES.has(type) || BOTH_TYPES.has(type)
    if (!wantObjects && !wantSelections) {
      return { ok: false, error: `unknown type: '${type}'` }
    }
    const names: string[] = []
    if (wantObjects) {
      // Enabled is the object's own visible flag, which is what enable /
      // disable set. A named selection keeps no such state here, so
      // enabled_only leaves the selections as they are.
      const hidden = enabledOnly ? hiddenObjectIds(ctx, cc.sceneId) : new Set<number>()
      names.push(...resolveObjects(ctx, cc.sceneId, 'all').filter((o) => !hidden.has(o.uid)).map((o) => o.name))
    }
    if (wantSelections) {
      const defs = getSelDefs(ctx, { sceneId: cc.sceneId })
      names.push(...defs.scene)
    }
    cc.print(formatNameList(names))
    return { ok: true }
  },
}

/**
 * `group name, members`: PyMOL's grouping of objects, which scripts then name
 * as one (`group 1k4c, 1k4c_*` and `zoom 1k4c`). CueMol does not group
 * objects, so the objects stay as they are in the scene tree, and the name
 * is kept by the console: in a selection it is every atom of the members (a
 * scoped selection, `scopedSelections.ts`), and `enable` / `disable` show
 * and hide the members. The members are the objects at the time of the
 * `group`. Other actions (`open`, `close`, `ungroup`, ...) are skipped.
 */
const group: PymCommand = {
  name: 'group',
  params: [{ name: 'name' }, { name: 'members', default: '' }, { name: 'action', default: 'auto' }, { name: 'quiet', default: '1' }],
  mode: 'strict',
  mutates: false,
  summary: 'Name a set of objects as one, for selections and enable / disable.',
  run(ctx, args, cc) {
    const name = args.name.trim()
    const action = args.action.trim()
    if (action !== 'auto' && action !== 'add') {
      cc.warn(`group: ${action} is skipped (not supported)`)
      return { ok: true }
    }
    const words = args.members.trim().split(/\s+/).filter((w) => w !== '')
    const found = words.flatMap((w) => resolveObjects(ctx, cc.sceneId, w)).filter((o) => o.name !== name)
    let table = groups.get(cc.sceneId)
    if (!table) {
      table = new Map()
      groups.set(cc.sceneId, table)
    }
    const uids = [...new Set([...(action === 'add' ? table.get(name) ?? [] : []), ...found.map((o) => o.uid)])]
    if (uids.length === 0) {
      cc.warn(`group: no object matches "${args.members.trim()}"; "${name}" was not made`)
      return { ok: true }
    }
    table.set(name, uids)
    setScopedSelection(cc.sceneId, name, new Map(uids.map((uid) => [uid, '*'])))
    return { ok: true }
  },
}

export const OBJECT_COMMANDS: PymCommand[] = [
  visibilityCommand('enable', true),
  visibilityCommand('disable', false),
  getNames,
  group,
]

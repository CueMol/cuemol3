/**
 * @file plugins/pymol-console/worker/commands/settingCommands.ts
 * @description `set`, `get`, `unset` and `bg_color`.
 *
 * PyMOL has one flat namespace of about a thousand settings; CueMol has typed
 * properties on the scene, an object, a renderer or the view. There is no
 * table that could map one onto the other, so the rule here is: a handful of
 * PyMOL names that have an exact CueMol counterpart are aliased, and anything
 * else is tried as a CueMol property name. The settings of one
 * representation (`stick_radius`, `cartoon_transparency`) go to the
 * console's renderers for it instead (repSettings.ts). That way `set` reaches every
 * property the inspector shows, and the PyMOL names people actually type for
 * the overlapping settings still work.
 *
 * The property's own type decides how the typed string is read, which is why
 * the entry is fetched before the write rather than guessed at.
 */

import { getGenericProps, getSelHitCount } from '@renderer/worker/server/plugin-api/scene'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import type { GenericPropEntry, PropTargetType } from '@renderer/worker/shared/genericProps'
import type { CmdContext, CmdOutcome, PymCommand } from './types'
import { isAllSelection, isDefaulted, runOp, toBoolean, toNumber } from './helpers'
import { moleculeSelections, molecules, resolveObjects, resolveOneObject, resolveRenderers } from './names'
import { refreshSideChainHelper, setSideChainHelper, sideChainHelperOn } from './shown'
import { parseRgb } from './colorCommands'
import { toCueMolColor } from './pymolColors'
import { REP_SETTINGS, getRepSetting, onOff, resetProp, setRepSetting, unsetRepSetting } from './repSettings'
import { setAtomScale } from './ballSettings'
import { isPymolSetting, pymolSettingName } from '../pymolNames'
import { SCENE_SETTINGS } from './sceneSettings'

/** A PyMOL setting name that has an exact CueMol counterpart. */
export interface SettingAlias {
  /** The CueMol property name. */
  prop: string
  /** Where the property lives, when it is not the default target. */
  nodeType?: PropTargetType
  /** True when PyMOL's flag is the negation of CueMol's. */
  invert?: boolean
}

/**
 * The names worth aliasing.
 *
 * Deliberately short. A longer table would be a second, silently incomplete
 * spelling of the property list, and a name missing from it is more confusing
 * than a name that was never claimed.
 */
export const SETTING_ALIASES: Readonly<Record<string, SettingAlias>> = {
  bg_rgb: { prop: 'bgcolor' },
  orthoscopic: { prop: 'perspective', nodeType: 'view', invert: true },
}

/**
 * The failure for a name that is no CueMol property: a PyMOL setting with no
 * counterpart is skipped (so a `.pml` script goes on past its look-tuning
 * `set` lines), anything else is a misspelling and stops.
 */
function unknownSetting(name: string): CmdOutcome {
  if (isPymolSetting(name.trim())) {
    return { ok: false, error: `Error: "${name.trim()}" is a PyMOL setting with no CueMol counterpart`, unsupported: true }
  }
  return { ok: false, error: `Error: unknown setting: "${name}"` }
}

/** Where a `set` / `get` / `unset` reads or writes. */
export interface Target {
  nodeId: number
  nodeType: 'scene' | 'view' | 'object' | 'renderer'
}

export function resolveTarget(
  ctx: WorkerContext,
  cc: CmdContext,
  objectName: string,
  alias: SettingAlias | undefined,
): { ok: true; target: Target } | { ok: false; error: string } {
  if (alias?.nodeType === 'view') {
    return { ok: true, target: { nodeId: cc.viewId, nodeType: 'view' } }
  }
  const name = objectName.trim()
  if (name === '') return { ok: true, target: { nodeId: cc.sceneId, nodeType: 'scene' } }
  // PyMOL's third argument names an object; here it may also name a
  // renderer (an isomesh, pym:sticks) or the view, which carry the
  // properties PyMOL keeps as per-object settings.
  if (name === 'view') return { ok: true, target: { nodeId: cc.viewId, nodeType: 'view' } }
  if (resolveObjects(ctx, cc.sceneId, name).length > 0) {
    const found = resolveOneObject(ctx, cc.sceneId, name)
    if (!found.ok) return found
    return { ok: true, target: { nodeId: found.obj.uid, nodeType: 'object' } }
  }
  const rends = resolveRenderers(ctx, cc.sceneId, name)
  if (rends.length === 1) return { ok: true, target: { nodeId: rends[0].rendId, nodeType: 'renderer' } }
  if (rends.length > 1) {
    const names = rends.map((r) => `${r.objName}/${r.rendName}`).join(', ')
    return { ok: false, error: `Error: "${name}" names more than one renderer (${names})` }
  }
  return { ok: false, error: `Error: nothing named "${name}" (an object, a renderer, or view)` }
}

/** The property entry `propName` refers to on `target`, if there is one. */
export function findEntry(
  ctx: WorkerContext,
  cc: CmdContext,
  target: Target,
  propName: string,
): GenericPropEntry | null {
  const props = getGenericProps(ctx, {
    sceneId: cc.sceneId,
    nodeId: target.nodeId,
    nodeType: target.nodeType,
  })
  if (!props.ok) return null
  return props.entries.find((e) => e.key === propName) ?? null
}

/** Read the typed string the way the property's C++ type expects. */
function coerce(
  entry: GenericPropEntry,
  raw: string,
  invert: boolean,
): string | number | boolean | null {
  switch (entry.type) {
    case 'boolean': {
      const v = toBoolean(raw)
      if (v === null) return null
      return invert ? !v : v
    }
    case 'integer': {
      const n = toNumber(raw)
      return n !== null && Number.isInteger(n) ? n : null
    }
    case 'real':
      return toNumber(raw)
    default: {
      // A colour takes PyMOL's names and [r, g, b] as `color` does.
      if (/AbstractColor|Color/.test(entry.type)) return parseRgb(raw) ?? toCueMolColor(raw)
      // Strings, enums, and the other object types C++ parses from a string
      // (a selection) go through unchanged.
      if (entry.enumdef && !entry.enumdef.includes(raw)) return null
      return raw
    }
  }
}

/** PyMOL's `cartoon_side_chain_helper` (helpers.ts `setSideChainHelper`). */
const SIDE_CHAIN_HELPER = 'cartoon_side_chain_helper'

/**
 * `set` / `unset` of `cartoon_side_chain_helper` (value null) for the named
 * objects or globally, writing their sticks and lines again.
 */
async function setSideChainHelperSetting(ctx: WorkerContext, cc: CmdContext, raw: string | null, objectName: string): Promise<CmdOutcome> {
  const on = raw === null ? null : onOff(raw)
  if (raw !== null && on === null) return { ok: false, error: `Error: "${raw}" is not a valid value for ${SIDE_CHAIN_HELPER}` }
  const name = objectName.trim()
  const objs = molecules(ctx, cc.sceneId, name)
  if (name !== '' && objs.length === 0) return { ok: false, error: `Error: no object named "${name}"` }
  if (name === '') setSideChainHelper(cc.sceneId, null, on)
  else for (const obj of objs) setSideChainHelper(cc.sceneId, obj.uid, on)
  for (const obj of objs) await refreshSideChainHelper(ctx, cc, obj.uid)
  return { ok: true }
}

const set: PymCommand = {
  name: 'set',
  params: [
    { name: 'name' },
    { name: 'value', default: '1' },
    { name: 'selection', default: '' },
    { name: 'state', default: '0' },
    { name: 'updates', default: '1' },
    { name: 'log', default: '0' },
    { name: 'quiet', default: '1' },
  ],
  // PyMOL's `set ambient=0.3` is a value, not a named argument.
  mode: 'legacy',
  mutates: true,
  summary: 'Set a property on the scene or an object.',
  completions: [
    { source: 'settings', description: 'setting', suffix: ', ' },
    // PyMOL has no entry here, so `set <name>, <TAB>` globs the directory --
    // filenames, for a property value. Where the value set is known exactly
    // (an enum, a flag) it is offered; anything open still falls back.
    { source: 'settingValue', description: 'value', suffix: ', ' },
    { source: 'names', description: 'name', suffix: ', ' },
  ],
  async run(ctx, args, cc) {
    if (!isDefaulted(args.state, '0')) cc.warn('set: state is ignored (not supported)')
    // PyMOL's own reading of the name: an old alias or a unique prefix.
    const typed = args.name.trim()
    const known = REP_SETTINGS[typed] ?? SCENE_SETTINGS[typed] ?? SETTING_ALIASES[typed]
    args = { ...args, name: known !== undefined ? typed : (pymolSettingName(typed) ?? typed) }

    // A selection rather than an object (`set transparency, 0.5, i. 1-100`):
    // CueMol keeps these per renderer, so each object it covers gets the value.
    const where = args.selection.trim()
    if (where !== '' && isAllSelection(where)) {
      args = { ...args, selection: '' }
    } else if (where !== '' && where !== 'view' && resolveObjects(ctx, cc.sceneId, where).length === 0 && resolveRenderers(ctx, cc.sceneId, where).length === 0) {
      const sels = moleculeSelections(ctx, cc.sceneId, where)
      const objs = sels.ok
        ? sels.items.filter((it) => (getSelHitCount(ctx, { sceneId: cc.sceneId, molId: it.obj.uid, selStr: it.selStr }).count ?? 0) > 0)
        : []
      if (objs.length > 0 && args.name.trim() === 'sphere_scale') {
        const scale = toNumber(args.value)
        if (scale === null || scale < 0) return { ok: false, error: `Error: "${args.value}" is not a valid value for sphere_scale` }
        for (const { obj, selStr } of objs) {
          const res = await setAtomScale(ctx, cc, obj.uid, selStr, scale)
          if (!res.ok) return res
        }
        return { ok: true }
      }
      if (objs.length > 0) {
        cc.warn(`set: ${args.name} is set for the whole of each object "${where}" covers (CueMol keeps it per representation)`)
        let last: CmdOutcome = { ok: true }
        for (const { obj } of objs) {
          last = await set.run(ctx, { ...args, selection: obj.name }, cc)
          if (!last.ok) return last
        }
        return last
      }
    }
    if (args.name.trim() === SIDE_CHAIN_HELPER) return setSideChainHelperSetting(ctx, cc, args.value, args.selection)
    const sceneSetting = SCENE_SETTINGS[args.name.trim()]
    if (sceneSetting) {
      if (args.selection.trim() !== '') cc.warn(`set: ${args.name.trim()} applies to the whole scene; the object is ignored`)
      return sceneSetting(ctx, cc, args.name.trim(), args.value)
    }
    const repSetting = REP_SETTINGS[args.name.trim()]
    if (repSetting) return setRepSetting(ctx, cc, args.name.trim(), repSetting, args.value, args.selection)
    const alias = SETTING_ALIASES[args.name.trim()]
    const propName = alias?.prop ?? args.name.trim()
    const target = resolveTarget(ctx, cc, args.selection, alias)
    if (!target.ok) return target

    const entry = findEntry(ctx, cc, target.target, propName)
    if (!entry) return unknownSetting(args.name)
    if (entry.readonly) return { ok: false, error: `Error: "${args.name}" is read only` }

    const value = coerce(entry, args.value, alias?.invert ?? false)
    if (value === null) {
      const allowed = entry.enumdef ? ` (one of ${entry.enumdef.join(', ')})` : ''
      return { ok: false, error: `Error: "${args.value}" is not a valid ${entry.type}${allowed}` }
    }

    // Converted (and inverted) here; set_node_prop reads the text back by type.
    const own = target.target.nodeType === 'scene' || target.target.nodeType === 'view'
    const res = await runOp(ctx, cc, 'set_node_prop', {
      nodeType: target.target.nodeType,
      nodeId: own ? null : target.target.nodeId,
      prop: propName,
      value: String(value),
    })
    if (!res.ok) return { ok: false, error: `Error: could not set "${args.name}"` }
    return { ok: true }
  },
}

const get: PymCommand = {
  name: 'get',
  params: [
    { name: 'name' },
    { name: 'selection', default: '' },
    { name: 'state', default: '0' },
    { name: 'quiet', default: '1' },
  ],
  mode: 'strict',
  mutates: false,
  summary: 'Print a property of the scene or an object.',
  completions: [
    { source: 'settings', description: 'setting', suffix: ', ' },
    { source: 'objects', description: 'object', suffix: ', ' },
  ],
  run(ctx, args, cc) {
    if (!isDefaulted(args.state, '0')) cc.warn('get: state is ignored (not supported)')
    if (args.name.trim() === SIDE_CHAIN_HELPER) {
      const obj = molecules(ctx, cc.sceneId, args.selection.trim() || 'all')[0]
      const on = obj ? sideChainHelperOn(cc.sceneId, obj.uid) : false
      cc.print(` get: ${SIDE_CHAIN_HELPER} = ${on ? 'on' : 'off'}`)
      return { ok: true }
    }
    const repSetting = REP_SETTINGS[args.name.trim()]
    if (repSetting) return getRepSetting(ctx, cc, args.name.trim(), repSetting, args.selection)
    const alias = SETTING_ALIASES[args.name.trim()]
    const propName = alias?.prop ?? args.name.trim()
    const target = resolveTarget(ctx, cc, args.selection, alias)
    if (!target.ok) return target

    const entry = findEntry(ctx, cc, target.target, propName)
    if (!entry) return unknownSetting(args.name)
    const shown = alias?.invert && typeof entry.value === 'boolean' ? !entry.value : entry.value
    cc.print(` get: ${args.name} = ${String(shown)}`)
    return { ok: true }
  },
}

const unset: PymCommand = {
  name: 'unset',
  params: [
    { name: 'name' },
    { name: 'selection', default: '' },
    { name: 'state', default: '0' },
    { name: 'updates', default: '1' },
    { name: 'log', default: '0' },
    { name: 'quiet', default: '1' },
  ],
  mode: 'strict',
  mutates: true,
  summary: 'Restore a property to its default.',
  completions: [
    { source: 'settings', description: 'setting', suffix: ', ' },
    { source: 'names', description: 'name', suffix: ', ' },
  ],
  async run(ctx, args, cc) {
    // PyMOL's own reading of the name, as set does (`unset ray_shadows`).
    const typedName = args.name.trim()
    if (REP_SETTINGS[typedName] === undefined && SCENE_SETTINGS[typedName] === undefined && SETTING_ALIASES[typedName] === undefined) {
      args = { ...args, name: pymolSettingName(typedName) ?? typedName }
    }
    if (!isDefaulted(args.state, '0')) cc.warn('unset: state is ignored (not supported)')
    if (args.name.trim() === SIDE_CHAIN_HELPER) return setSideChainHelperSetting(ctx, cc, null, args.selection)
    const repSetting = REP_SETTINGS[args.name.trim()]
    if (repSetting) return unsetRepSetting(ctx, cc, args.name.trim(), repSetting, args.selection)
    const alias = SETTING_ALIASES[args.name.trim()]
    const propName = alias?.prop ?? args.name.trim()
    const target = resolveTarget(ctx, cc, args.selection, alias)
    if (!target.ok) return target

    const entry = findEntry(ctx, cc, target.target, propName)
    if (!entry) return unknownSetting(args.name)
    if (!entry.hasdefault) return { ok: false, error: `Error: "${args.name}" has no default` }

    if (!(await resetProp(ctx, cc, target.target.nodeType, target.target.nodeId, propName))) {
      return { ok: false, error: `Error: could not unset "${args.name}"` }
    }
    return { ok: true }
  },
}

const bgColor: PymCommand = {
  name: 'bg_color',
  params: [{ name: 'color', default: 'black' }],
  mode: 'strict',
  mutates: true,
  summary: 'Set the background colour.',
  completions: [{ source: 'colors', description: 'color', suffix: '' }],
  async run(ctx, args, cc) {
    const color = toCueMolColor(args.color)
    if (color === null) return { ok: false, error: `Error: unknown color: "${args.color}"` }
    const res = await runOp(ctx, cc, 'set_node_prop', { nodeType: 'scene', prop: 'bgcolor', value: color })
    if (!res.ok) return { ok: false, error: 'Error: could not set the background colour' }
    return { ok: true }
  },
}

/**
 * `set_bond name, value, selection1, selection2`: a bond setting. CueMol
 * draws a representation's bonds alike, so a stick or line setting is set
 * for the whole of each object the bonds are in (the scene's default for
 * `all`), with a warning when the selection was narrower.
 */
const setBond: PymCommand = {
  name: 'set_bond',
  params: [
    { name: 'name' },
    { name: 'value' },
    { name: 'selection1', default: '(all)' },
    { name: 'selection2', default: '' },
    { name: 'state', default: '0' },
    { name: 'updates', default: '1' },
    { name: 'log', default: '0' },
    { name: 'quiet', default: '1' },
  ],
  mode: 'strict',
  mutates: true,
  summary: 'Set a bond setting (stick or line) for whole objects.',
  completions: [
    { source: 'settings', description: 'setting', suffix: ', ' },
    null,
    { source: 'selections', description: 'selection', suffix: ', ' },
  ],
  async run(ctx, args, cc) {
    const name = args.name.trim()
    const setting = REP_SETTINGS[name]
    if (!setting || !['sticks', 'lines'].includes(setting.rep)) {
      return { ok: false, error: `Error: set_bond: "${name}" has no CueMol counterpart`, unsupported: true }
    }
    const sel = args.selection1.trim()
    if (isAllSelection(sel) && (args.selection2.trim() === '' || isAllSelection(args.selection2))) {
      return setRepSetting(ctx, cc, name, setting, args.value, '')
    }
    const objs = moleculeSelections(ctx, cc.sceneId, sel)
    if (!objs.ok) return objs
    cc.warn(`set_bond: ${name} is set for the whole of each object (CueMol has no per-bond value)`)
    for (const it of objs.items) {
      const res = await setRepSetting(ctx, cc, name, setting, args.value, it.obj.name)
      if (!res.ok) return res
    }
    return { ok: true }
  },
}

export const SETTING_COMMANDS: PymCommand[] = [set, get, unset, bgColor, setBond]

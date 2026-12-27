/**
 * setGenericProp write-path contract.
 *
 * Pins the UXP `commitPropChange` parity added for the renderer-common page:
 * an `object<MolSelection>` write compiles the string via `makeSel` and sets
 * the resulting SelCommand, while every other (scalar) write sets the raw
 * value directly. Wrapper setters are spied via a plain object literal (see
 * tritium/CLAUDE.md "wrapper setter spying").
 */

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'

vi.mock('@renderer/worker/server/services/props/target', () => ({
  resolvePropTarget: vi.fn(),
}))
// Run the mutation body synchronously (no real UndoManager) while exposing a
// spy so tests can assert whether / when a write went through a transaction.
const withUndoTxnSpy = vi.hoisted(() =>
  vi.fn((_scene: unknown, _label: string, fn: () => unknown) => fn()),
)
vi.mock('@renderer/worker/server/services/withUndoTxn', () => ({
  withUndoTxn: withUndoTxnSpy,
}))
vi.mock('@renderer/worker/server/services/helpers/makeSel', () => ({
  makeSel: vi.fn(),
}))
vi.mock('@renderer/worker/server/services/helpers/parseGenericProps', () => ({
  parseGenericProps: () => [],
}))
vi.mock('@renderer/worker/server/actions/serviceOps', () => ({
  recordOp: vi.fn(),
  recordPropWrite: vi.fn(),
  recordRenameNode: vi.fn(),
}))

import { services } from '@renderer/worker/server/services/props/props.service'
import { resolvePropTarget } from '@renderer/worker/server/services/props/target'
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel'
import { recordOp, recordPropWrite, recordRenameNode } from '@renderer/worker/server/actions/serviceOps'
import { okOf } from '@renderer/worker/testing'

const setProp = vi.fn()
const resetProp = vi.fn()
const target = { setProp, resetProp, getPropsJSON: () => '[]' }
const scene = { uid: 42 }
const ctx = {} as never

function call(over: Record<string, unknown>) {
  return services.setGenericProp(ctx, {
    sceneId: 1,
    nodeId: 2,
    nodeType: 'renderer',
    propName: 'x',
    op: 'set',
    valueType: 'string',
    ...over,
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  ;(resolvePropTarget as Mock).mockReturnValue({ scene, target })
})

describe('setGenericProp', () => {
  it('writes a scalar value as it is, once, in one "Change property" txn', () => {
    const res = call({ propName: 'alpha', valueType: 'real', value: 0.5 })
    expect(res.ok).toBe(true)
    expect(setProp.mock.calls).toEqual([['alpha', 0.5]])
    expect(makeSel).not.toHaveBeenCalled()
    expect(withUndoTxnSpy).toHaveBeenCalledTimes(1)
    expect(withUndoTxnSpy.mock.calls[0][1]).toBe('Change property: alpha')
  })

  it('compiles an object<MolSelection> value and sets the SelCommand', () => {
    ;(makeSel as Mock).mockReturnValue({ wrapped: 'NATIVE_SEL' })
    const res = call({ propName: 'sel', valueType: 'object<MolSelection>', value: 'protein' })
    expect(res.ok).toBe(true)
    expect(makeSel).toHaveBeenCalledWith(ctx, 'protein', 42)
    expect(setProp).toHaveBeenCalledWith('sel', 'NATIVE_SEL')
  })

  it('fails (no write) when a selection string does not compile', () => {
    ;(makeSel as Mock).mockReturnValue(null)
    const res = call({ propName: 'sel', valueType: 'object<MolSelection>', value: 'bogus(' })
    expect(res.ok).toBe(false)
    expect(setProp).not.toHaveBeenCalled()
  })

  it('resets a property to its default', () => {
    const res = call({ propName: 'alpha', op: 'reset', valueType: '' })
    expect(res.ok).toBe(true)
    expect(resetProp).toHaveBeenCalledWith('alpha')
    expect(setProp).not.toHaveBeenCalled()
  })

  it('re-derives the map renderers\' mode style in the same txn as a map_type write', () => {
    // A DensityMap's kind picks its renderers' default style (Default* vs
    // CryoEM*); the swap must ride the map_type txn so one undo reverts both.
    const applyStyles = vi.fn()
    const rend = { type_name: 'contour', style: 'DefaultContour,EgLineThin', applyStyles }
    const map = {
      setProp, resetProp, getPropsJSON: () => '[]',
      map_type_resolved: 'em',
      getRendCount: () => 1,
      getRendererByIndex: () => rend,
    }
    ;(resolvePropTarget as Mock).mockReturnValue({ scene, target: map })
    const res = call({ nodeType: 'object', propName: 'map_type', valueType: 'enum', value: 'em' })
    expect(res.ok).toBe(true)
    expect(setProp).toHaveBeenCalledWith('map_type', 'em')
    expect(applyStyles).toHaveBeenCalledWith('CryoEMContour,EgLineThin')
    expect(withUndoTxnSpy).toHaveBeenCalledTimes(1)
    expect(applyStyles.mock.invocationCallOrder[0]).toBeGreaterThan(setProp.mock.invocationCallOrder[0])
  })

  it('a name label renderer\'s format relabels all its labels in the same txn', () => {
    // A label with its own format (console `label`) or text (PSE) ignores the
    // renderer's format; the GUI write drops those so the row takes effect.
    const resetLabelFormats = vi.fn(() => true)
    const rend = { setProp, resetProp, getPropsJSON: () => '[]', resetLabelFormats }
    ;(resolvePropTarget as Mock).mockReturnValue({ scene, target: rend })

    call({ propName: 'format', value: '{name}' })
    expect(setProp).toHaveBeenCalledWith('format', '{name}')
    expect(resetLabelFormats).toHaveBeenCalledTimes(1)
    expect(withUndoTxnSpy).toHaveBeenCalledTimes(1)

    call({ propName: 'font_size', valueType: 'real', value: 14 })
    expect(resetLabelFormats).toHaveBeenCalledTimes(1)
  })

  it('routes a scene name write through Scene.setName(), not setProp', () => {
    // Scene.name is a readonly C++ property; renaming goes via setName() so the
    // propChanged("name") event fires (tree + tab strip stay in sync).
    const setName = vi.fn()
    const sceneTarget = { setName, setProp, resetProp, getPropsJSON: () => '[]', uid: 42 }
    ;(resolvePropTarget as Mock).mockReturnValue({ scene: sceneTarget, target: sceneTarget })
    const res = call({ nodeType: 'scene', propName: 'name', valueType: 'string', value: 'NewScene' })
    expect(res.ok).toBe(true)
    expect(setName).toHaveBeenCalledWith('NewScene')
    expect(setProp).not.toHaveBeenCalled()
    expect(withUndoTxnSpy).toHaveBeenCalledTimes(1)

    // The routing is scene-only: a renderer's name is an ordinary property.
    ;(resolvePropTarget as Mock).mockReturnValue({ scene, target })
    expect(call({ nodeType: 'renderer', propName: 'name', valueType: 'string', value: 'rib2' }).ok).toBe(true)
    expect(setProp).toHaveBeenCalledWith('name', 'rib2')
    expect(setName).toHaveBeenCalledTimes(1)
  })

  // --- rendGroup name writes (membership is a name reference) ---

  it('renames a rendGroup and re-assigns each member group string in one txn', () => {
    const setChildGroup = vi.fn()
    const setOtherGroup = vi.fn()
    const clientObj = { rend_uids: '50,100,101' }
    const grp = {
      uid: 50, name: 'oldGrp', setProp, resetProp,
      getPropsJSON: () => '[]',
      getClientObj: () => clientObj,
    }
    const child = {
      uid: 100,
      get group() { return 'oldGrp' },
      set group(v: string) { setChildGroup(v) },
    }
    const other = {
      uid: 101,
      get group() { return '' },
      set group(v: string) { setOtherGroup(v) },
    }
    const sceneWithRends = {
      uid: 42,
      getRendByName: vi.fn(() => null),
      getRenderer: vi.fn((id: number) =>
        id === 50 ? grp : id === 100 ? child : id === 101 ? other : null),
    }
    ;(resolvePropTarget as Mock).mockReturnValue({ scene: sceneWithRends, target: grp })
    const res = call({
      nodeType: 'rendGroup', propName: 'name', valueType: 'string', value: ' newGrp ',
    })
    expect(res.ok).toBe(true)
    // Trimmed name written; member matched by OLD name follows; unrelated
    // sibling untouched. One txn covers the whole rename.
    expect(setProp).toHaveBeenCalledWith('name', 'newGrp')
    expect(setChildGroup).toHaveBeenCalledWith('newGrp')
    expect(setOtherGroup).not.toHaveBeenCalled()
    expect(withUndoTxnSpy).toHaveBeenCalledTimes(1)
  })

  it('rejects a rendGroup rename that collides with another renderer scene-wide', () => {
    const grp = {
      uid: 50, name: 'oldGrp', setProp, resetProp,
      getPropsJSON: () => '[]',
      getClientObj: () => null,
    }
    const sceneWithDup = { uid: 42, getRendByName: vi.fn(() => ({ uid: 60 })) }
    ;(resolvePropTarget as Mock).mockReturnValue({ scene: sceneWithDup, target: grp })
    const res = call({
      nodeType: 'rendGroup', propName: 'name', valueType: 'string', value: 'taken',
    })
    expect(res.ok).toBe(false)
    expect(setProp).not.toHaveBeenCalled()
    expect(withUndoTxnSpy).not.toHaveBeenCalled()
  })

  // --- Realtime drag write modes ---

  it('previews a write without an undo transaction and returns no entries', () => {
    const res = okOf(call({ propName: 'alpha', valueType: 'real', value: 0.7, mode: 'preview' }))
    expect(res.ok).toBe(true)
    expect(res.entries).toEqual([])
    expect(setProp).toHaveBeenCalledWith('alpha', 0.7)
    expect(withUndoTxnSpy).not.toHaveBeenCalled()
  })

  it('realtime commit restores the original (txn-free) then commits the final inside a txn', () => {
    const res = call({
      propName: 'alpha',
      valueType: 'real',
      value: 0.7,
      mode: 'commit',
      originalValue: 0.2,
    })
    expect(res.ok).toBe(true)
    // Not a default before the drag: restored by value, not by resetProp.
    expect(resetProp).not.toHaveBeenCalled()
    expect(setProp).toHaveBeenNthCalledWith(1, 'alpha', 0.2)
    expect(setProp).toHaveBeenNthCalledWith(2, 'alpha', 0.7)
    expect(withUndoTxnSpy).toHaveBeenCalledTimes(1)
    // The restore precedes opening the txn; the final write happens inside it.
    expect(setProp.mock.invocationCallOrder[0]).toBeLessThan(
      withUndoTxnSpy.mock.invocationCallOrder[0],
    )
    expect(setProp.mock.invocationCallOrder[1]).toBeGreaterThan(
      withUndoTxnSpy.mock.invocationCallOrder[0],
    )
  })

  it('defers a density map filter over a realtime commit and settles it inside the txn', () => {
    // Each filter write would run an inverse FFT, and the last preview has
    // already built the committed state: the restore and the commit are
    // deferred, and endFilterUpdate runs before the txn closes so that a
    // refused value rolls back instead of leaving an undo step.
    const order: string[] = []
    const map = {
      setProp: (name: string, v: unknown) => { order.push(`set ${name}=${String(v)}`) },
      resetProp: vi.fn(),
      getPropsJSON: () => '[]',
      beginFilterUpdate: () => { order.push('begin') },
      endFilterUpdate: () => { order.push('end') },
    }
    ;(resolvePropTarget as Mock).mockReturnValue({ scene, target: map })
    withUndoTxnSpy.mockImplementationOnce((_scene: unknown, _label: string, fn: () => unknown) => {
      order.push('txn-open')
      const r = fn()
      order.push('txn-close')
      return r
    })
    const res = call({
      nodeType: 'object', propName: 'filter_bfactor', valueType: 'real',
      value: 40, mode: 'commit', originalValue: 0,
    })
    expect(res.ok).toBe(true)
    expect(order).toEqual([
      'begin', 'set filter_bfactor=0', 'txn-open', 'set filter_bfactor=40', 'end', 'txn-close',
    ])
  })

  it('writes a view property outside any txn (C++ keeps no undo for it; an empty commit drops Redo)', () => {
    const res = call({ nodeType: 'view', propName: 'perspective', valueType: 'boolean', value: true })
    expect(res.ok).toBe(true)
    expect(setProp).toHaveBeenCalledWith('perspective', true)
    expect(withUndoTxnSpy).not.toHaveBeenCalled()
  })

  // --- Default-flag-aware restore (undo reverts the default state too) ---

  it('realtime commit of a default prop restores via resetProp before the txn', () => {
    const res = call({
      propName: 'alpha',
      valueType: 'real',
      value: 0.7,
      mode: 'commit',
      originalValue: 0.2,
      originalWasDefault: true,
    })
    expect(res.ok).toBe(true)
    // resetProp (flag + value) restores the pre-drag default state, txn-free,
    // so the in-txn setProp re-trips the default -> non-default transition.
    expect(resetProp).toHaveBeenCalledWith('alpha')
    expect(setProp).toHaveBeenCalledWith('alpha', 0.7)
    expect(withUndoTxnSpy).toHaveBeenCalledTimes(1)
    expect(resetProp.mock.invocationCallOrder[0]).toBeLessThan(
      withUndoTxnSpy.mock.invocationCallOrder[0],
    )
    expect(setProp.mock.invocationCallOrder[0]).toBeGreaterThan(
      withUndoTxnSpy.mock.invocationCallOrder[0],
    )
  })

  it('aborts txn-free with no entries: resetProp for a default prop, setProp(original) otherwise', () => {
    const wasDefault = okOf(call({
      propName: 'alpha',
      valueType: 'real',
      value: 0.2,
      mode: 'abort',
      originalWasDefault: true,
    }))
    expect(wasDefault.entries).toEqual([])
    expect(resetProp).toHaveBeenCalledWith('alpha')
    expect(setProp).not.toHaveBeenCalled()

    resetProp.mockClear()
    const res = call({
      propName: 'alpha',
      valueType: 'real',
      value: 0.2,
      mode: 'abort',
      originalWasDefault: false,
    })
    expect(res.ok).toBe(true)
    expect(setProp).toHaveBeenCalledWith('alpha', 0.2)
    expect(resetProp).not.toHaveBeenCalled()
    expect(withUndoTxnSpy).not.toHaveBeenCalled()
  })

  // The action log replays what is recorded here, so which op stands for a
  // write is a wire format: a group's cascaded visibility and its rename are
  // their own ops (they carry the members along), the rest a property write.
  it('records a cascaded group visibility as set_visible, a group rename as a rename, the rest as a property write', () => {
    const grp = {
      uid: 50, name: 'g1', setProp, resetProp,
      getPropsJSON: () => '[]',
      getClientObj: () => ({ rend_uids: '50' }),
    }
    const grpScene = { uid: 42, getRendByName: () => null, getRenderer: () => grp }
    ;(resolvePropTarget as Mock).mockReturnValue({ scene: grpScene, target: grp })

    call({ nodeId: 50, nodeType: 'rendGroup', propName: 'visible', valueType: 'boolean', value: false, cascadeGroupVisibility: true })
    expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
      [42, 'set_visible', { nodeId: 50, nodeType: 'rendGroup', visible: false }, ['nodeId']],
    ])
    expect(recordPropWrite).not.toHaveBeenCalled()

    call({ nodeId: 50, nodeType: 'rendGroup', propName: 'name', value: 'g2' })
    expect(vi.mocked(recordRenameNode).mock.calls.map((c) => c.slice(1))).toEqual([[42, 'rendGroup', 50, 'g2']])
    expect(recordPropWrite).not.toHaveBeenCalled()

    // The raw property editor does not ask for the cascade.
    call({ nodeId: 50, nodeType: 'rendGroup', propName: 'visible', valueType: 'boolean', value: true })
    expect(recordPropWrite).toHaveBeenCalledTimes(1)
    expect(recordOp).toHaveBeenCalledTimes(1)
  })
})

/**
 * `getGenericProps` also reports which molecule the node's selection
 * properties are about, so the picker can count the atoms an expression
 * matches. A molecular renderer answers with its client object; a surface or
 * map renderer is attached to something else and names its reference molecule
 * in a property instead.
 */
describe('getGenericProps - selection-context molecule', () => {
  const mol = { getClassName: () => 'MolCoord', uid: 7 }

  /** A scene holding `mol` under `molName`, plus whatever else is named. */
  function sceneWith(byName: Record<string, unknown>) {
    return { uid: 42, getObjectByName: (n: string) => byName[n] ?? null }
  }

  function read(nodeType: 'renderer' | 'object' | 'scene' = 'renderer') {
    return services.getGenericProps(ctx, { sceneId: 1, nodeId: 2, nodeType } as never)
  }

  it('answers with the client object of a molecular renderer', () => {
    ;(resolvePropTarget as Mock).mockReturnValue({
      scene: sceneWith({}),
      target: { getPropsJSON: () => '[]', getClientObj: () => mol },
    })
    expect(okOf(read()).molId).toBe(7)
  })

  it('falls back to the molecule a surface renderer names in `target`', () => {
    ;(resolvePropTarget as Mock).mockReturnValue({
      scene: sceneWith({ mol1: mol }),
      target: {
        getPropsJSON: () => '[]',
        getClientObj: () => ({ getClassName: () => 'MolSurfObj', uid: 9 }),
        target: 'mol1',
      },
    })
    expect(okOf(read()).molId).toBe(7)
  })

  it('falls back to the boundary molecule of a map renderer', () => {
    ;(resolvePropTarget as Mock).mockReturnValue({
      scene: sceneWith({ mol1: mol }),
      target: {
        getPropsJSON: () => '[]',
        getClientObj: () => ({ getClassName: () => 'DensityMap', uid: 9 }),
        bndry_molname: 'mol1',
      },
    })
    expect(okOf(read()).molId).toBe(7)
  })

  it('reports no molecule when the named one is gone, rather than a wrong uid', () => {
    ;(resolvePropTarget as Mock).mockReturnValue({
      scene: sceneWith({}),
      target: {
        getPropsJSON: () => '[]',
        getClientObj: () => ({ getClassName: () => 'MolSurfObj', uid: 9 }),
        target: 'deleted',
      },
    })
    expect(okOf(read()).molId).toBeUndefined()
  })

  it('an Object node answers for itself, and only when it is a molecule', () => {
    ;(resolvePropTarget as Mock).mockReturnValue({ scene: sceneWith({}), target: { ...mol, getPropsJSON: () => '[]' } })
    expect(okOf(read('object')).molId).toBe(7)
    ;(resolvePropTarget as Mock).mockReturnValue({
      scene: sceneWith({}),
      target: { getClassName: () => 'DensityMap', uid: 9, getPropsJSON: () => '[]' },
    })
    expect(okOf(read('object')).molId).toBeUndefined()
    // The type label is the C++ class name the inspector's object pages are
    // keyed by; it used to read a property the wrappers do not have and came
    // back as "Object" for everything, so no object page ever showed.
    expect(okOf(read('object')).typeLabel).toBe('DensityMap')
  })

  it('has no molecule for a Scene node', () => {
    ;(resolvePropTarget as Mock).mockReturnValue({
      scene: sceneWith({}),
      target: { getPropsJSON: () => '[]', name: 'scene1' },
    })
    expect(okOf(read('scene')).molId).toBeUndefined()
  })
})

describe('non-resettable name / sel', () => {
  it('refuses to reset a name or a selection: no resetProp, no transaction', () => {
    expect(call({ nodeType: 'rendGroup', propName: 'name', op: 'reset', valueType: '' }).ok).toBe(false)
    expect(call({ nodeType: 'object', propName: 'sel', op: 'reset', valueType: '' }).ok).toBe(false)
    expect(resetProp).not.toHaveBeenCalled()
    expect(withUndoTxnSpy).not.toHaveBeenCalled()
  })

  it('refuses an abort that would reset the name to its "default"', () => {
    const res = call({
      propName: 'name', op: 'set', value: 'r1', mode: 'abort', originalWasDefault: true,
    })
    expect(res.ok).toBe(false)
    expect(resetProp).not.toHaveBeenCalled()
    expect(setProp).not.toHaveBeenCalled()
  })

  it('resetGenericProps skips name / sel and resets the rest in one transaction', () => {
    ;(resolvePropTarget as Mock).mockReturnValue({
      scene,
      target: { ...target, hasProp: () => true },
    })
    const res = services.resetGenericProps(ctx, {
      sceneId: 1, nodeId: 2, nodeType: 'renderer', propNames: ['name', 'alpha', 'sel', 'width'],
    })
    expect(res.ok).toBe(true)
    expect(withUndoTxnSpy).toHaveBeenCalledTimes(1)
    expect(withUndoTxnSpy.mock.calls[0][1]).toBe('Reset 2 properties')
    expect(resetProp.mock.calls.map((c) => c[0])).toEqual(['alpha', 'width'])
  })

  it('resetGenericProps with nothing but name / sel opens no transaction', () => {
    ;(resolvePropTarget as Mock).mockReturnValue({
      scene,
      target: { ...target, hasProp: () => true },
    })
    const res = services.resetGenericProps(ctx, {
      sceneId: 1, nodeId: 2, nodeType: 'renderer', propNames: ['name'],
    })
    expect(res.ok).toBe(false)
    expect(withUndoTxnSpy).not.toHaveBeenCalled()
    expect(resetProp).not.toHaveBeenCalled()
  })

  it('setGenericProps fails before the transaction when a write resets the name', () => {
    const res = services.setGenericProps(ctx, {
      sceneId: 1,
      nodeId: 2,
      nodeType: 'renderer',
      writes: [
        { propName: 'alpha', op: 'set', valueType: 'real', value: 0.5 },
        { propName: 'name', op: 'reset', valueType: '' },
      ],
    })
    expect(res.ok).toBe(false)
    expect(withUndoTxnSpy).not.toHaveBeenCalled()
    expect(setProp).not.toHaveBeenCalled()
  })
})

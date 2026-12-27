/**
 * @file worker/server/services/select/focusMolSelection.test.ts
 * @description What `focusMolSelection` writes to the action log: the
 * `focus_selection` op. A replay of the log reads this record, so its shape
 * is a wire contract of the service.
 */
import { describe, it, expect, vi } from 'vitest'

vi.mock('@renderer/worker/server/services/helpers/makeSel', () => ({
  makeSel: vi.fn((_ctx: unknown, expr: string) => ({ toString: () => expr })),
}))
vi.mock('@renderer/worker/server/actions/serviceOps', () => ({ recordOp: vi.fn() }))

import { focusMolSelection } from '@renderer/worker/server/services/select/focusMolSelection'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { fakeObject, fakeScene, fakeView, makeWorkerCtx } from '@renderer/worker/testing'

describe('focusMolSelection action-log record', () => {
  it('records focus_selection, the current selection as null, and nothing when no atom matches', () => {
    const getAtomSelSize = vi.fn(() => 3)
    const fitView2 = vi.fn()
    const mol = fakeObject({ uid: 10, extra: { sel: { toString: () => 'chain B' }, getAtomSelSize, fitView2 } })
    const view = fakeView({ uid: 2 })
    const { ctx } = makeWorkerCtx({ scenes: [fakeScene({ uid: 100, objects: [mol], views: [view] })] })
    const args = { sceneId: 100, viewId: 2, molId: 10, zoom: true }

    expect(focusMolSelection(ctx, { ...args, selStr: 'chain A' }).ok).toBe(true)
    expect(focusMolSelection(ctx, { ...args, selStr: null }).ok).toBe(true)
    getAtomSelSize.mockReturnValueOnce(0)
    expect(focusMolSelection(ctx, { ...args, selStr: 'chain Z' }).ok).toBe(false)

    expect(fitView2).toHaveBeenCalledTimes(2)
    expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
      [100, 'focus_selection', { objId: 10, selection: 'chain A', zoom: true }, ['objId']],
      [100, 'focus_selection', { objId: 10, selection: null, zoom: true }, ['objId']],
    ])
  })
})

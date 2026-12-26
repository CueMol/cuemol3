/**
 * @file renderer/__test__/showFullMapRegionService.test.ts
 * @description `showFullMapRegion` (the Density map pane's Full button and the
 * `show_full_map` op): the full region and the dropped zone are one undo
 * step, and the view fit is outside it (the live view is not in the undo
 * history), so a single Undo puts back the box and the zone.
 */

import { describe, expect, it, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

vi.mock('@renderer/worker/server/actions/serviceOps', () => ({ recordOp: vi.fn(), recordPropWrite: vi.fn() }))

import { showFullMapRegion } from '@renderer/worker/server/services/map/volume'

describe('showFullMapRegion', () => {
  it('writes the full region and an empty zone in one undo txn, then fits the view', () => {
    const log: string[] = []
    const map = { fitView: vi.fn(() => log.push('fitView')) }
    const rend = {
      setProp: vi.fn((k: string, v: string) => log.push(`${k}=${v}`)),
      getClientObj: () => map,
    }
    const scene = {
      uid: 100,
      getRenderer: (id: number) => (id === 50 ? rend : null),
      startUndoTxn: vi.fn(() => log.push('start')),
      commitUndoTxn: vi.fn(() => log.push('commit')),
      rollbackUndoTxn: vi.fn(),
    }
    const view = { uid: 7, getScene: () => scene }
    const ctx = {
      sceMgr: { getScene: (id: number) => (id === 100 ? scene : null), getView: (id: number) => (id === 7 ? view : null) },
    } as unknown as WorkerContext

    expect(showFullMapRegion(ctx, { sceneId: 100, rendId: 50, viewId: 7 }).ok).toBe(true)
    expect(log).toEqual(['start', 'region_mode=full', 'bndry_molname=', 'commit', 'fitView'])
  })
})

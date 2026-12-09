/**
 * @file plugins/pymol-console/worker/commands/pymolName.test.ts
 * @description An object PyMOL could not have named is reached by PyMOL's
 * spelling of its name.
 *
 * CueMol lets a name hold a space or a quote; PyMOL's grammar has no way to
 * write one, so every command naming such an object failed. The spelling is
 * PyMOL's own (`ObjectMakeValidName`), which is what a script written against
 * PyMOL uses for the same file.
 */

import { describe, it, expect, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

vi.mock('@renderer/worker/server/services/scene/listSceneObjects', () => ({
  listSceneObjects: () => ({
    ok: true,
    objects: [{ uid: 10, name: 'lig "A"', className: 'MolCoord' }, { uid: 11, name: 'mol2', className: 'MolCoord' }],
  }),
}))
vi.mock('@renderer/worker/server/services/select/getSelHitCount', () => ({ getSelHitCount: () => ({ count: 1 }) }))

import { moleculeSelections, pymolName, resolveObjects } from './helpers'

const ctx = {
  styleMgr: { getStrData: () => '', getStrDataDefsJSON: () => '[]' },
} as unknown as WorkerContext

describe('pymolName', () => {
  it('spells a name as PyMOL does: one _ per run of other characters, none at the ends', () => {
    expect(pymolName('lig "A"')).toBe('lig_A')
    expect(pymolName(' my  obj ')).toBe('my_obj')
    expect(pymolName('1abc_A.b+c-d^e')).toBe('1abc_A.b+c-d^e')
  })
})

describe('an object whose name PyMOL cannot write', () => {
  it('is found by PyMOL\'s spelling, by a command and inside a selection', () => {
    expect(resolveObjects(ctx, 7, 'lig_A').map((o) => o.uid)).toEqual([10])
    expect(resolveObjects(ctx, 7, 'lig_*').map((o) => o.uid)).toEqual([10])

    const used = moleculeSelections(ctx, 7, 'lig_A and resi 5')
    expect(used).toMatchObject({ ok: true, named: true })
    if (!used.ok) return
    // Only the molecule named: the other one holds no match.
    expect(used.items.map((i) => [i.obj.uid, i.selStr])).toEqual([[10, '(all) and (resi 5)']])
  })
})

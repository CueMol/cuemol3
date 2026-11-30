/**
 * @file plugins/pymol-console/worker/commands/sideChainHelper.test.ts
 * @description `cartoon_side_chain_helper`: the sticks leave out the main
 * chain of the residues the cartoon draws, and show / hide keep working on
 * what was shown.
 *
 * The helper's part is written into the sticks' selection and taken off
 * again when it is read (`readShown`), so a show after it combines with the
 * atoms shown, not with the narrowed ones, and a change of the cartoon is
 * followed (`refreshSideChainHelper`).
 */

import { describe, it, expect, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

const { props } = vi.hoisted(() => ({ props: new Map<number, string>([[2, 'protein'], [3, 'resi 10:20']]) }))

vi.mock('@renderer/worker/server/catalog/refs', () => ({
  objectNodes: () => [{ id: 1, type: 'object', name: 'm', children: [] }],
  rendererNodesOf: () => [
    { id: 2, type: 'renderer', name: 'pym:cartoon', children: [] },
    { id: 3, type: 'renderer', name: 'pym:sticks', children: [] },
  ],
}))
vi.mock('@renderer/worker/server/services/props/read', () => ({
  getGenericProps: (_ctx: unknown, a: { nodeId: number }) => ({ ok: true, entries: [{ key: 'sel', value: props.get(a.nodeId) ?? '' }] }),
}))
vi.mock('@plugins/console/worker/dialect-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@plugins/console/worker/dialect-api')>()),
  runOp: async (_ctx: unknown, _cc: unknown, _d: string, name: string, args: { rendId: number; selection: string }) => {
    if (name === 'set_renderer_selection') props.set(args.rendId, args.selection)
    return { ok: true }
  },
}))

import { readShown, refreshSideChainHelper, setSideChainHelper } from './helpers'
import type { CmdContext } from './types'

const ctx = {} as WorkerContext
const cc = { sceneId: 1 } as unknown as CmdContext

describe('cartoon_side_chain_helper', () => {
  it('narrows the sticks to the side chains where the cartoon is, and reads back what was shown', async () => {
    setSideChainHelper(1, null, true)
    await refreshSideChainHelper(ctx, cc, 1)
    expect(props.get(3)).toBe('(resi 10:20) and not ((protein) and not (bysidech (protein)))')
    expect(readShown(ctx, 1, 3, 'pym:sticks')).toBe('resi 10:20')

    // The cartoon changes: the helper follows it.
    props.set(2, 'protein and not resi 1:12')
    await refreshSideChainHelper(ctx, cc, 1)
    expect(props.get(3)).toBe('(resi 10:20) and not ((protein and not resi 1:12) and not (bysidech (protein and not resi 1:12)))')

    setSideChainHelper(1, null, false)
    await refreshSideChainHelper(ctx, cc, 1)
    expect(props.get(3)).toBe('resi 10:20')
  })
})

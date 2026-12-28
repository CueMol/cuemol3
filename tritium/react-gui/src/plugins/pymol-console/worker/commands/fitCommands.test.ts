/**
 * @file plugins/pymol-console/worker/commands/fitCommands.test.ts
 * @description Which molecule a superposition moves. PyMOL's `cealign` takes
 * the target first, the other commands the mobile one, and the wrong way
 * round still superposes, so nothing else would tell.
 */

import { beforeEach, describe, it, expect, vi } from 'vitest'
import { fakeObject, fakeScene, makeWorkerCtx } from '@renderer/worker/testing'
import type { CmdContext } from './types'

const { ops } = vi.hoisted(() => ({ ops: [] as { name: string; args: Record<string, unknown> }[] }))

vi.mock('@renderer/worker/server/catalog', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findOp: (name: string) => ({ name }),
  invokeOp: async (op: { name: string }, _ctx: unknown, args: Record<string, unknown>) => {
    ops.push({ name: op.name, args })
    return { ok: true }
  },
}))

import { FIT_COMMANDS } from './fitCommands'

const cc = {
  sceneId: 1, viewId: 2, cwd: '/', print: vi.fn(), warn: vi.fn(), markMutated: vi.fn(),
  streamId: (tag: string) => tag, noteStream: vi.fn(), stopped: () => false,
} as unknown as CmdContext

describe('fit commands', () => {
  beforeEach(() => { ops.length = 0 })

  it.each([
    { name: 'align', movId: 10, refId: 20 },
    { name: 'super', movId: 10, refId: 20 },
    { name: 'pair_fit', movId: 10, refId: 20 },
    { name: 'cealign', movId: 20, refId: 10 },
  ])('$name molA, molB: moves $movId onto $refId', async ({ name, movId, refId }) => {
    const mol = (uid: number, molName: string) => fakeObject({ uid, name: molName, extra: { getAtomSelSize: () => 5 } })
    const { ctx } = makeWorkerCtx({
      scenes: [fakeScene({ uid: 1, objects: [mol(10, 'molA'), mol(20, 'molB')] })],
      createObj: () => ({ compile: () => true }),
      extra: { styleMgr: { getStrData: () => '' } },
    })
    const cmd = FIT_COMMANDS.find((c) => c.name === name)!
    // By position, as they are typed.
    const typed = ['molA', 'molB']
    const args = Object.fromEntries(cmd.params.map((p, i) => [p.name, typed[i] ?? p.default ?? '']))

    expect(await cmd.run(ctx, args, cc)).toEqual({ ok: true })
    expect(ops).toEqual([{ name: 'superpose', args: expect.objectContaining({ movId, refId }) }])
  })
})

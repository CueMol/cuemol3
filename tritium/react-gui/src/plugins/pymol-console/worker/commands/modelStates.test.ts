/**
 * @file plugins/pymol-console/worker/commands/modelStates.test.ts
 * @description `split_states`: an object per model of the file the object was
 * read from, named as PyMOL names them.
 *
 * The file is read again with every model into a scratch object, which is
 * copied once per model; each copy keeps only its model's chains, which get
 * the file's names back (`02_A` -> `A`), and the scratch object goes.
 */

import { describe, it, expect, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

const { ops } = vi.hoisted(() => ({ ops: [] as { name: string; args: Record<string, unknown> }[] }))

vi.mock('@renderer/worker/server/services/file/headlessOpen', () => ({
  buildHeadlessFileOpenOptions: () => ({ renderer: { rendererType: '', presetName: 'DefaultPymRendPreset' } }),
}))
vi.mock('./repCommands', () => ({ adoptPresetRenderers: async () => {}, repOfRendererType: () => null }))
vi.mock('./repSettings', () => ({ applyRememberedToObject: async () => {} }))
vi.mock('./names', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./names')>()),
  molecules: (_ctx: unknown, _scene: number, name: string) => [{ uid: name === 'nm__models' ? 50 : 10, name }],
  resolveObjects: () => [],
}))
vi.mock('./objects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./objects')>()),
  duplicateObject: async (_ctx: unknown, _cc: unknown, obj: { uid: number }, name: string) => {
    ops.push({ name: 'duplicate', args: { nodeId: obj.uid, name } })
    return { uid: 60 + ops.filter((o) => o.name === 'duplicate').length, name }
  },
}))
vi.mock('./helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./helpers')>()),
  runOp: async (_ctx: unknown, _cc: unknown, name: string, args: Record<string, unknown>) => {
    ops.push({ name, args })
    if (name === 'get_models') {
      return {
        ok: true,
        data: { models: [{ model: 1, chains: ['A'], names: ['A'] }, { model: 2, chains: ['02_A'], names: ['A'] }] },
      }
    }
    return { ok: true }
  },
}))

import { noteSource, STATE_COMMANDS } from './modelStates'
import type { CmdContext } from './types'

const cc = { sceneId: 1, viewId: 2, print: vi.fn(), warn: vi.fn() } as unknown as CmdContext

describe('split_states', () => {
  it('reads every model again and makes an object of each with its own chains, named <object>_000n', async () => {
    noteSource(1, 'nm', { path: '/data/1nmr.pdb', reader: 'pdb' })
    const split = STATE_COMMANDS.find((c) => c.name === 'split_states')!
    const res = await split.run({} as WorkerContext, { object: 'nm', first: '1', last: '-1', prefix: '', quiet: '1' }, cc)

    expect(res).toEqual({ ok: true })
    expect(ops[0]).toMatchObject({ name: 'load_pdb', args: { path: '/data/1nmr.pdb', name: 'nm__models', loadModel: true } })
    expect(ops.slice(2).map((o) => [o.name, o.args.nodeId ?? o.args.objId, o.args.name ?? o.args.selection, o.args.chain])).toEqual([
      ['duplicate', 50, 'nm_0001', undefined],
      ['delete_atoms', 61, 'not (chain A)', undefined],
      ['duplicate', 50, 'nm_0002', undefined],
      ['delete_atoms', 62, 'not (chain 02_A)', undefined],
      ['rename_chain', 62, 'chain 02_A', 'A'],
      ['delete_node', 50, undefined, undefined],
    ])
  })
})

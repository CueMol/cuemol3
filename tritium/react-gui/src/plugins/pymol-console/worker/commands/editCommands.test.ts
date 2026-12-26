/**
 * @file plugins/pymol-console/worker/commands/editCommands.test.ts
 * @description What `create` and `extract` do to the scene, op by op.
 *
 * Both are built from ops (copy, paste, rename, delete atoms), and the order
 * and the selections they cut with are the contract: the copy keeps only the
 * selection, `extract` also takes it out of the source, and `create` leaves
 * the source alone. A selection over two objects is refused, since CueMol
 * copies one molecule at a time. `symexp` makes a moved copy per symmetry
 * mate, named as PyMOL names them.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

const { state } = vi.hoisted(() => ({
  state: {
    ops: [] as { name: string; args: Record<string, unknown> }[],
    copies: 0,
    items: [] as { obj: { uid: number; name: string }; selStr: string }[],
  },
}))

vi.mock('@renderer/worker/server/services/select/getSelHitCount', () => ({ getSelHitCount: () => ({ count: 3 }) }))
vi.mock('./names', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./names')>()),
  moleculeSelections: () => ({ ok: true, items: state.items, named: false }),
  molecules: () => [{ uid: 10, name: 'src' }],
  resolveObjects: () => [],
}))
vi.mock('./objects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./objects')>()),
  duplicateObject: async (_ctx: unknown, _cc: unknown, obj: { uid: number }, name: string) => {
    state.ops.push({ name: 'duplicate', args: { nodeId: obj.uid, name } })
    return { uid: 20 + state.copies++, name }
  },
}))
vi.mock('./helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./helpers')>()),
  runOp: async (_ctx: unknown, _cc: unknown, name: string, args: Record<string, unknown>) => {
    state.ops.push({ name, args })
    if (name === 'get_symmetry_mates') {
      return { ok: true, data: { mates: [{ op: 1, t: [0, 1, 0], matrix: 'M1' }, { op: 3, t: [-1, 0, 0], matrix: 'M3' }] } }
    }
    return { ok: true }
  },
}))

import { EDIT_COMMANDS } from './editCommands'
import type { CmdContext } from './types'

const cc = { sceneId: 1, viewId: 2, print: vi.fn(), warn: vi.fn() } as unknown as CmdContext
const run = (name: string, args: Record<string, string>) =>
  EDIT_COMMANDS.find((c) => c.name === name)!.run({} as WorkerContext, args, cc)
const args = (name: string, selection: string) => ({
  name, selection, source_state: '0', target_state: '0', discrete: '0', zoom: '-1', quiet: '1',
})

describe('create and extract', () => {
  beforeEach(() => {
    state.ops.length = 0
    state.copies = 0
    state.items = [{ obj: { uid: 10, name: 'src' }, selStr: 'chain B' }]
  })

  it('copies the molecule, names the copy and keeps only the selection in it; extract also cuts the source', async () => {
    expect(await run('create', args('chB', 'chain B'))).toEqual({ ok: true })
    expect(state.ops.map((o) => [o.name, o.args.nodeId ?? o.args.objId, o.args.name ?? o.args.selection])).toEqual([
      ['duplicate', 10, 'chB'],
      ['delete_atoms', 20, 'not (chain B)'],
    ])

    state.ops.length = 0
    state.copies = 0
    expect(await run('extract', args('chB', 'chain B'))).toEqual({ ok: true })
    expect(state.ops.at(-1)).toEqual({ name: 'delete_atoms', args: { objId: 10, selection: 'chain B' } })
  })

  it('makes an object of its own from each object a selection covers', async () => {
    state.items.push({ obj: { uid: 11, name: 'other' }, selStr: 'organic' })
    expect(await run('extract', args('lig', 'organic'))).toEqual({ ok: true })
    expect(state.ops.filter((o) => o.name === 'duplicate').map((o) => [o.args.nodeId, o.args.name])).toEqual([[10, 'lig_src'], [11, 'lig_other']])
  })
})

describe('symexp', () => {
  beforeEach(() => {
    state.ops.length = 0
    state.copies = 0
    state.items = [{ obj: { uid: 10, name: 'src' }, selStr: '*' }]
  })

  it('makes a copy of the object per mate, named prefix + operator + translation, moved onto the mate', async () => {
    const res = await run('symexp', { prefix: 'sym', object: 'src', selection: 'src', cutoff: '2.5', segi: '0', quiet: '1' })
    expect(res).toEqual({ ok: true })
    expect(state.ops.filter((o) => o.name === 'duplicate' || o.name === 'move_atoms').map((o) => o.args.name ?? o.args.matrix)).toEqual([
      'sym01000100', 'M1', 'sym03-10000', 'M3',
    ])
    expect(state.ops.find((o) => o.name === 'move_atoms')!.args.objId).toBe(20)
  })
})

describe('alter', () => {
  beforeEach(() => {
    state.ops.length = 0
    state.items = [{ obj: { uid: 10, name: 'src' }, selStr: 'resi 96:103' }]
  })

  it('sets the secondary structure or the chain name, and skips what CueMol cannot change', async () => {
    const alter = EDIT_COMMANDS.find((c) => c.name === 'alter')!
    const run = (expression: string) => alter.run({} as WorkerContext, { selection: '96-103/', expression, quiet: '1', space: '' }, cc)
    expect(await run("ss='H'")).toEqual({ ok: true })
    expect(await run("chain='C'")).toEqual({ ok: true })
    expect(state.ops.map((o) => [o.name, o.args.type ?? o.args.chain])).toEqual([
      ['set_secondary_structure', 'helix'],
      ['rename_chain', 'C'],
    ])
    expect(await run('vdw=0.5')).toMatchObject({ ok: false, unsupported: true })
  })
})

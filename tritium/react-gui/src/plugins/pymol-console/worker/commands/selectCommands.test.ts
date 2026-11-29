/**
 * @file plugins/pymol-console/worker/commands/selectCommands.test.ts
 * @description `select` never stores a name that refers to itself.
 *
 * `select water, solvent` translates to CueMol's own `water`, so stored as it
 * is the name would be defined as itself, which recursed until the app
 * crashed. The name's current meaning is spelled out instead -- and only
 * where it is a reference: the translator parenthesises every reference, so
 * the `A` of `chain A` is never touched.
 *
 * A name whose selection names objects (`select na, mol1 and resi 751`) is
 * kept per molecule, and a later line using it means those atoms in mol1 and
 * nothing in the other molecules -- until `select` redefines it.
 */

import { describe, it, expect, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

vi.mock('@renderer/worker/server/services/scene/listSceneObjects', () => ({
  listSceneObjects: () => ({
    ok: true,
    objects: [{ uid: 10, name: 'mol1', className: 'MolCoord' }, { uid: 11, name: 'mol2', className: 'MolCoord' }],
  }),
}))
// Every expression matches something, so the distance operators keep their cross-molecule terms.
vi.mock('@renderer/worker/server/services/select/getSelHitCount', () => ({ getSelHitCount: () => ({ count: 1 }) }))
vi.mock('@plugins/console/worker/dialect-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@plugins/console/worker/dialect-api')>()),
  runOp: async () => ({ ok: true }),
}))

import { SELECT_COMMANDS, inlineOwnName } from './selectCommands'
import { moleculeSelections } from './helpers'
import type { CmdContext } from './types'

const defs: Record<string, string> = { water: 'rprop type=water', sele: 'chain A' }
const ctx = {
  styleMgr: { getStrData: (_cat: string, name: string) => defs[name] ?? '', getStrDataDefsJSON: () => '[]' },
} as unknown as WorkerContext

describe('select: a name that refers to itself', () => {
  it('spells out the current meaning of its own name, and nothing else', () => {
    expect(inlineOwnName(ctx, 1, 'water', 'water')).toBe('(rprop type=water)')
    expect(inlineOwnName(ctx, 1, 'sele', '(sele) and (resi 1:10)')).toBe('((chain A)) and (resi 1:10)')
    expect(inlineOwnName(ctx, 1, 'A', '(chain A) and (resi 1)')).toBe('(chain A) and (resi 1)')
    expect(inlineOwnName(ctx, 1, 'fresh', '(fresh) or (resi 1)')).toBe('(none) or (resi 1)')
  })
})

describe('select: a name that names objects', () => {
  it('is kept per molecule and read back as those atoms only, until redefined', async () => {
    const cc = { sceneId: 7, viewId: 1, print: vi.fn(), warn: vi.fn() } as unknown as CmdContext
    const select = SELECT_COMMANDS.find((c) => c.name === 'select')!
    const run = (name: string, selection: string) =>
      select.run(ctx, { name, selection, enable: '-1', quiet: '1', merge: '0', state: '0' }, cc)

    expect(await run('na', 'mol1 and resi 751+752')).toEqual({ ok: true })
    const used = moleculeSelections(ctx, 7, 'na around 6')
    expect(used).toMatchObject({ ok: true, named: true })
    if (!used.ok) return
    // Around reaches across objects: mol2 atoms near mol1's na count too.
    expect(used.items.map((i) => [i.obj.name, i.selStr])).toEqual([
      ['mol1', '(((all) and (resi 751,752))) around 6'],
      ['mol2', '((none) around 6) or ((((all) and (resi 751,752))) around 6 ["mol1"])'],
    ])
    // A name built on it names objects too, so it is kept the same way.
    expect(await run('site', 'mol2 or na')).toEqual({ ok: true })
    const site = moleculeSelections(ctx, 7, 'site')
    if (!site.ok) return
    expect(site.items.map((i) => [i.obj.name, i.selStr])).toEqual([
      ['mol1', '((none) or (((all) and (resi 751,752))))'],
      ['mol2', '((all) or (none))'],
    ])

    // Redefined without objects, the name is the scene's own again.
    expect(await run('na', 'resn NA')).toEqual({ ok: true })
    const again = moleculeSelections(ctx, 7, 'na')
    expect(again).toMatchObject({ ok: true, named: false })
  })
})

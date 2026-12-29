/**
 * @file plugins/chimerax-console/worker/commands/mapCommands.test.ts
 * @description What `volume`, `volume zone` and `volume unzone` write on a map's renderers.
 *
 * What the scene does not show as an error: a level written as sigma
 * instead of the map's own value, transparency written as opacity, a step
 * written where CueMol ignores it (a contour over a box is always drawn at
 * step 1), and an `unzone` that empties the boundary selection -- which
 * means every atom of the molecule -- instead of the molecule name; a
 * keyword the console does not do that throws away the rest of the command
 * (`color tan` after `encloseVolume`); and an EDS map left in CueMol's blue
 * box instead of ChimeraX's grey mesh of the whole map at its top 1% level;
 * and `sdLevel` / `rmsLevel` written as sigmas (`siglevel`, a top fraction
 * on a cryo-EM map) instead of the map value ChimeraX works out.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { CmdContext } from '@plugins/console/worker/dialect-api'

const { state } = vi.hoisted(() => ({
  state: {
    ops: [] as { name: string; args: Record<string, unknown> }[],
    /** The map renderer's type and the region it draws now. */
    type: 'contour',
    region: 'box',
    /** The molecules `nearAtoms` reaches, by uid. */
    near: [10],
  },
}))

vi.mock('../runOp', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runOp: async (_ctx: unknown, _cc: unknown, name: string, args: Record<string, unknown>) => {
    state.ops.push({ name, args })
    return { ok: true, data: name === 'set_renderer_type' ? { rendererId: 51 } : undefined }
  },
}))
vi.mock('../targets', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  targetsOf: () => ({
    ok: true,
    targets: state.near.map((uid) => ({ obj: { uid, model: uid / 10, name: `m${uid}`, className: 'MolCoord' }, sel: 'resi 20' })),
  }),
}))
vi.mock('./fileCommands', () => ({
  objectsOf: () => ({ ok: true, objs: [{ uid: 20, model: 2, name: 'map', className: 'DensityMap' }] }),
}))
vi.mock('@renderer/worker/server/catalog/refs', () => ({
  objectNodes: () => [{ id: 20, children: [{ id: 50, type: 'renderer' }] }],
  rendererNodesOf: (obj: { children: unknown[] }) => obj.children,
}))
vi.mock('@renderer/worker/server/services/props/read', () => ({
  getGenericProps: () => ({
    ok: true,
    // The map's statistics (mean 1, standard deviation 2) and its renderer.
    entries: [
      { key: 'type_name', value: state.type }, { key: 'region_mode_resolved', value: state.region },
      { key: 'den_mean', value: 1 }, { key: 'den_sigma', value: 2 },
    ],
  }),
}))
vi.mock('@renderer/worker/server/services/helpers/sceneResolver', () => ({
  getSceneOrNull: () => ({ getObject: () => ({ getLevelAtTopFraction: (f: number) => (f === 0.01 ? 1.5 : NaN), getLevelForEnclosedVolume: (v: number) => 1 / v }) }),
}))

import { applyXrayMapDefaults, MAP_COMMANDS } from './mapCommands'

const ctx = {} as WorkerContext
const cc = { sceneId: 1, viewId: 2, print: vi.fn(), warn: vi.fn() } as unknown as CmdContext

/** Run a command with the given arguments, the rest at their defaults. */
async function run(name: keyof typeof MAP_COMMANDS, given: Record<string, string>) {
  const cmd = MAP_COMMANDS[name]
  return cmd.run(ctx, Object.fromEntries(cmd.args.map((a) => [a.name, given[a.name] ?? a.default ?? ''])), cc)
}

/** The writes, as `prop=value` (set_node_prop) or `op key=value`. */
const writes = () => state.ops.map((o) => (o.name === 'set_node_prop' ? `${o.args.prop}=${o.args.value}` : `${o.name} ${JSON.stringify(o.args)}`))

beforeEach(() => {
  state.ops.length = 0
  state.type = 'contour'
  state.region = 'box'
  state.near = [10]
})

describe('volume', () => {
  it('writes the level as the map value, transparency as opacity, and a step only where CueMol uses it', async () => {
    expect((await run('volume', { volumes: '#2', level: '0.5', transparency: '0.3' })).ok).toBe(true)
    expect(writes()).toEqual(['level=0.5', 'set_map_contour {"rendId":50,"color":null,"alpha":0.7}'])

    // A contour over a box is drawn at step 1 whatever lod says: refused before anything is written.
    state.ops.length = 0
    expect((await run('volume', { volumes: '#2', step: '2' })).ok).toBe(false)
    expect((await run('volume', { volumes: '#2', step: '3' })).ok).toBe(false)
    expect(state.ops).toEqual([])
    // Over the whole map it thins.
    expect((await run('volume', { volumes: '#2', step: '2', region: 'all' })).ok).toBe(true)
    expect(writes()).toEqual(['region_mode=full', 'lod=step2'])
  })

  it('turns sdLevel and rmsLevel into map values from the mean and standard deviation', async () => {
    expect((await run('volume', { volumes: '#2', sdLevel: '1.5' })).ok).toBe(true)
    expect((await run('volume', { volumes: '#2', rmsLevel: '2' })).ok).toBe(true)
    expect(writes()).toEqual(['level=4', `level=${2 * Math.sqrt(5)}`])
  })

  it('writes the level that encloses a volume, the first of several, and not beside another level', async () => {
    expect((await run('volume', { volumes: '#2', fastEncloseVolume: '100,50' })).ok).toBe(true)
    expect((await run('volume', { volumes: '#2', encloseVolume: '1000' })).ok).toBe(true)
    expect(writes()).toEqual(['level=0.01', 'level=0.001'])
    expect((await run('volume', { volumes: '#2', encloseVolume: '100', level: '1' })).ok).toBe(false)
    expect((await run('volume', { volumes: '#2', encloseVolume: 'big' })).ok).toBe(false)
    expect(writes()).toHaveLength(2)
  })

  it('skips a keyword it does not do with a warning and applies the rest of the command', async () => {
    expect((await run('volume', { volumes: '#2', surfaceLevels: '1,2', color: 'tan' })).ok).toBe(true)
    expect(writes()).toEqual(['set_map_contour {"rendId":50,"color":"tan","alpha":null}'])
    expect(cc.warn).toHaveBeenCalledWith(expect.stringMatching(/^volume: surfaceLevels is not supported .*; skipped$/))
  })

  it('draws an EDS map as ChimeraX does: grey, the whole map, the top 1% level, in thin mesh lines', async () => {
    expect((await applyXrayMapDefaults(ctx, cc, { uid: 20, model: 2, name: 'eds 1a0m' } as never)).ok).toBe(true)
    expect(writes()).toEqual([
      'region_mode=full', 'width=0.5', 'level=1.5', 'set_map_contour {"rendId":50,"color":"#b2b2b2"}',
    ])
  })
})

describe('volume zone / unzone', () => {
  it('sets the boundary to one molecule, and unzone empties the molecule name', async () => {
    expect((await run('volumeZone', { volumes: '#2', nearAtoms: '#1:20', range: '3' })).ok).toBe(true)
    expect(writes()).toEqual(['bndry_molname=m10', 'bndry_sel=resi 20', 'bndry_rng=3'])

    state.ops.length = 0
    state.near = [10, 20]
    expect((await run('volumeZone', { volumes: '#2', nearAtoms: '#1,2', range: '3' })).ok).toBe(false)
    expect(state.ops).toEqual([])

    await run('volumeUnzone', { volumes: '#2' })
    expect(writes()).toEqual(['bndry_molname=', 'region_mode=full'])
  })
})

describe('volume gaussian / volume sharpen', () => {
  it('filters the map itself, with ChimeraX widths and B-factors as a crystallographic B', async () => {
    // sDev is a real-space width: B = 8 pi^2 sdev^2. ChimeraX's bfactor is
    // sdev = sqrt(B / (3 * 8 pi^2)), a third of the crystallographic B;
    // sharpen negates it.
    expect((await run('volumeGaussian', { volumes: '#2', sDev: '2' })).ok).toBe(true)
    expect((await run('volumeGaussian', { volumes: '#2', bfactor: '90' })).ok).toBe(true)
    expect((await run('volumeSharpen', { volumes: '#2', bfactor: '90', modelId: '5' })).ok).toBe(true)
    expect(state.ops.map((o) => o.name)).toEqual(['set_map_filter', 'set_map_filter', 'set_map_filter'])
    expect(state.ops[0].args).toEqual({ objId: 20, bfactor: 8 * Math.PI * Math.PI * 4 })
    expect(state.ops[1].args.bfactor).toBe(30)
    expect(state.ops[2].args.bfactor).toBe(-30)
    // a keyword that only concerns the new map ChimeraX would make
    expect(cc.warn).toHaveBeenCalledWith('volume sharpen: modelId is not supported yet; ignored')
  })
})

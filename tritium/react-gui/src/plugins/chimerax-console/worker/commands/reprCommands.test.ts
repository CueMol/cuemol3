/**
 * @file plugins/chimerax-console/worker/commands/reprCommands.test.ts
 * @description What `surface`, `hide ... surfaces`, `transparency` and `label` write.
 *
 * The cases pin what the scene would get quietly wrong: one surface for the
 * whole molecule instead of one per chain (ChimeraX's surfaces are per
 * chain), a surface built from the atoms given instead of the chain's
 * polymer (the shape would change with the specification), a hide that
 * deletes the surface instead of narrowing what it shows, a transparency
 * that reaches the wrong renderers or a whole molecule when only part of it
 * was named, and a residue label on no atom or on every atom; and a new
 * surface that does not take the cartoon's colours (ChimeraX colours a new
 * surface from the ribbon), or fails on a molecule the console did not style.
 * `label` with no atoms must make no label: it changes the labels there are
 * (their own formats), as ChimeraX does. `surface dust` must reach only the
 * map renderers that take the metric (a mesh has no area or volume, and the
 * write would fail), with the metric as the C++ enum id, and `maxComponents`
 * on a map is the dust's size rank.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { CmdContext } from '@plugins/console/worker/dialect-api'

const { state } = vi.hoisted(() => ({
  state: {
    ops: [] as { name: string; args: Record<string, unknown> }[],
    /** The console's renderers on the molecule (uid 10), by name. */
    owned: new Map<string, number>(),
    /** Each renderer's `showsel`. */
    showsel: new Map<number, string>(),
    /** What the specification means in the molecule. */
    sel: '*',
    /** The chains an expression reaches. */
    chains: ['A', 'B'],
    nextId: 100,
    /** Each painted renderer's paint entries. */
    paint: new Map<number, { selStr: string; colorValue: string }[]>(),
    /** What replacePaint gave each renderer. */
    replaced: new Map<number, { selStr: string; colorValue: string }[]>(),
  },
}))

vi.mock('../runOp', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runOp: async (_ctx: unknown, _cc: unknown, name: string, args: Record<string, unknown>) => {
    state.ops.push({ name, args })
    if (name === 'create_renderer') state.owned.set(String(args.name), state.nextId++)
    if (name === 'set_node_prop' && args.prop === 'showsel') state.showsel.set(Number(args.nodeId), String(args.value))
    return { ok: true }
  },
}))
vi.mock('../display', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ownedOn: () => new Map(state.owned),
  ensureOwned: async () => ({ ok: true, ids: new Map(state.owned) }),
}))
vi.mock('../targets', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  emitContext: () => ({ chainsHit: () => state.chains, anyHit: () => true }),
  targetsOf: () => ({ ok: true, targets: [{ obj: { uid: 10, model: 1, name: 'm', className: 'MolCoord' }, sel: state.sel }] }),
  wholeMapsOf: (_ctx: unknown, _s: number, spec: string) => MAPS.filter((m) => `#${m.model}` === spec),
}))
vi.mock('../paint', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readPaint: async (_ctx: unknown, _cc: unknown, id: number) => state.paint.get(id) ?? null,
  replacePaint: async (_ctx: unknown, _cc: unknown, id: number, rows: { selStr: string; colorValue: string }[]) => {
    state.replaced.set(id, rows)
    return { ok: true }
  },
}))
// `#2` is a map drawn as an isosurface (renderer 21), `#3` one drawn as a
// mesh only (renderer 31, dust by size only); a map's zone is the map
// renderers' boundary (mapCommands.ts).
const { zoned, MAPS } = vi.hoisted(() => ({
  zoned: [] as unknown[][],
  MAPS: [
    { uid: 20, model: 2, name: 'map', className: 'DensityMap' },
    { uid: 30, model: 3, name: 'mesh', className: 'DensityMap' },
  ],
}))
vi.mock('./mapCommands', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  dustRenderersOf: (_ctx: unknown, _s: number, maps: { uid: number }[], metric = 'size') =>
    maps.filter((m) => m.uid === 20 || metric.startsWith('size')).map((m) => m.uid + 1),
  dustRefusal: (_ctx: unknown, _s: number, m: { uid: number }, metric = 'size') =>
    (m.uid === 30 && !metric.startsWith('size') ? 'a mesh has no area' : null),
  mapObjectsOf: (_ctx: unknown, _s: number, spec: string) => MAPS.filter((m) => `#${m.model}` === spec),
  zoneMaps: async (_ctx: unknown, _cc: unknown, cmd: string, maps: { uid: number }[], near: string, range: string) => {
    zoned.push([cmd, maps.map((m) => m.uid), near, range])
    return { ok: true }
  },
  unzoneMaps: async () => ({ ok: true }),
}))
vi.mock('./viewCommands', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  inheritSilhouettes: async () => ({ ok: true }),
}))
vi.mock('@renderer/worker/server/services/props/read', () => ({
  getGenericProps: (_ctx: unknown, a: { nodeId: number }) => ({ ok: true, entries: [{ key: 'showsel', value: state.showsel.get(a.nodeId) ?? '' }] }),
}))
vi.mock('@renderer/worker/server/services/helpers/simplifySel', () => ({ simplifySel: (_ctx: unknown, s: string) => s }))
vi.mock('../models', () => ({
  numberedObjects: () => [{ uid: 10, model: 1, name: 'm', className: 'MolCoord' }],
  isMolecule: () => true,
}))
// The residue label renderer (uid 60) has labels on atoms 5 and 7.
vi.mock('@renderer/worker/server/services/helpers/sceneResolver', () => ({
  getSceneOrNull: () => ({ getRenderer: (id: number) => (id === 60 ? { getLabelAtomIDsJSON: () => '[5,7]' } : null) }),
}))

import { REPR_COMMANDS, residueAnchors } from './reprCommands'
import { DISPLAY_COMMANDS } from './displayCommands'
import type { ChxCommand } from '../cli/command'

const ctx = {} as WorkerContext
const cc = { sceneId: 1, viewId: 2, print: vi.fn(), warn: vi.fn() } as unknown as CmdContext

/** A command's arguments as the binder hands them: every one present, '' when not given. */
function run(cmd: ChxCommand, given: Record<string, string>) {
  const args = Object.fromEntries(cmd.args.map((a) => [a.name, given[a.name] ?? a.default ?? '']))
  return cmd.run(ctx, args, cc)
}

/** The ops of one name, as their arguments. */
const opsNamed = (name: string) => state.ops.filter((o) => o.name === name).map((o) => o.args)

beforeEach(() => {
  state.ops.length = 0
  state.owned.clear()
  state.showsel.clear()
  state.sel = '*'
  state.chains = ['A', 'B']
  state.paint.clear()
  state.replaced.clear()
})

describe('surface', () => {
  it('makes one surface per chain from its polymer, and shows only the patches named', async () => {
    state.sel = 'resi 1:10'
    await run(REPR_COMMANDS.surface, { atoms: ':1-10' })
    expect(opsNamed('create_renderer').map((a) => [a.rendererType, a.name, a.selection])).toEqual([
      ['dsurface', 'chx:surface:A', '(chain A) and (protein or nucleic)'],
      ['dsurface', 'chx:surface:B', '(chain B) and (protein or nucleic)'],
    ])
    expect([...state.showsel.values()]).toEqual(['(resi 1:10) and (chain A)', '(resi 1:10) and (chain B)'])
  })

  it('colours a new surface from the cartoon, and leaves an unstyled molecule\'s surface as made', async () => {
    const rows = [{ selStr: '*', colorValue: '#ff0000' }, { selStr: 'chain B', colorValue: '#00ff00' }]
    state.owned.set('chx:cartoon', 50)
    state.paint.set(50, rows)
    await run(REPR_COMMANDS.surface, { atoms: '' })
    const made = [state.owned.get('chx:surface:A'), state.owned.get('chx:surface:B')]
    expect([...state.replaced.keys()]).toEqual(made)
    expect(state.replaced.get(made[0] as number)).toEqual(rows)

    // A molecule opened from the GUI: no console renderer to copy from.
    state.owned.clear()
    state.replaced.clear()
    expect((await run(REPR_COMMANDS.surface, { atoms: '' })).ok).toBe(true)
    expect(state.replaced.size).toBe(0)
  })

  it('hides patches by narrowing what the surface shows, keeping the surface', async () => {
    await run(REPR_COMMANDS.surface, { atoms: '' })
    state.sel = 'resi 1:10'
    await run(DISPLAY_COMMANDS.hide, { objects: ':1-10', what: 'surfaces', target: '' })
    expect(opsNamed('delete_node')).toEqual([])
    expect([...state.showsel.values()]).toEqual(['(chain A) and not (resi 1:10)', '(chain B) and not (resi 1:10)'])
  })
})

describe('transparency', () => {
  it('sets alpha on the renderers the target names (surfaces by default), and refuses part of a model', async () => {
    for (const n of ['chx:stick', 'chx:ball', 'chx:sphere', 'chx:cartoon', 'chx:nucl', 'chx:surface:A']) state.owned.set(n, state.nextId++)
    const id = (n: string) => state.owned.get(n)
    await run(REPR_COMMANDS.transparency, { objects: '', percent: '40', what: '', target: '' })
    expect(opsNamed('set_node_prop').map((a) => [a.nodeId, a.value])).toEqual([[id('chx:surface:A'), '0.6']])

    state.ops.length = 0
    await run(REPR_COMMANDS.transparency, { objects: '', percent: '100', what: '', target: 'c' })
    expect(opsNamed('set_node_prop').map((a) => [a.nodeId, a.value])).toEqual([[id('chx:cartoon'), '0'], [id('chx:nucl'), '0']])

    state.sel = 'resn CYS'
    const out = await run(REPR_COMMANDS.transparency, { objects: ':CYS', percent: '50', what: '', target: '' })
    expect(out.ok).toBe(false)
  })
})

describe('label', () => {
  it('hangs a residue label on CA, else C4\', else the first atom', () => {
    const atom = (id: number, name: string, residIndex: string) => ({ id, name, chainName: 'A', residIndex })
    expect(residueAnchors([
      atom(1, 'N', '1'), atom(2, 'CA', '1'),
      atom(3, 'P', '2'), atom(4, "C4'", '2'),
      atom(5, 'ZN', '3'), atom(6, 'X', '3'),
    ])).toEqual([2, 4, 5])
  })

  it('with no atoms, relabels only the labels there are, and asks for atoms when there are none', async () => {
    expect((await run(REPR_COMMANDS.label, { objects: '', text: 'site' })).ok).toBe(false)
    expect(opsNamed('set_atom_labels')).toEqual([])

    state.owned.set('chx:label:residues', 60)
    expect((await run(REPR_COMMANDS.label, { objects: '', text: 'site' })).ok).toBe(true)
    expect(opsNamed('set_atom_labels').map((a) => [a.selection, a.format])).toEqual([['aid 5,7', 'site']])
  })
})

describe('surface zone', () => {
  it('zones a map by its renderers\' boundary, as volume zone', async () => {
    const out = await run(REPR_COMMANDS.surfaceZone, { surfaces: '#2', nearAtoms: ':fpp', distance: '1.6' })
    expect(out.ok).toBe(true)
    expect(zoned).toEqual([['surface zone', [20], ':fpp', '1.6']])
  })
})

describe('surface dust', () => {
  const dustWrites = () => opsNamed('set_node_prop').map((a) => [a.nodeId, a.prop, a.value])

  it('writes the dust of a surface and of a mesh by size, refuses a mesh by area, and keeps the largest pieces for maxComponents', async () => {
    expect((await run(REPR_COMMANDS.surfaceDust, { surfaces: '#2', size: '20', metric: 'size rank' })).ok).toBe(true)
    expect(dustWrites()).toEqual([[21, 'dust_metric', 'size_rank'], [21, 'dust_size', '20']])

    state.ops.length = 0
    expect((await run(REPR_COMMANDS.surfaceDust, { surfaces: '#3' })).ok).toBe(true)
    expect(dustWrites()).toEqual([[31, 'dust_metric', 'size'], [31, 'dust_size', '5']])

    state.ops.length = 0
    const mesh = await run(REPR_COMMANDS.surfaceDust, { surfaces: '#3', metric: 'area' })
    expect(mesh).toMatchObject({ ok: false, unsupported: true })
    expect(state.ops).toEqual([])

    state.ops.length = 0
    vi.mocked(cc.warn).mockClear()
    await run(REPR_COMMANDS.surfaceZone, { surfaces: '#2', nearAtoms: ':fpp', maxComponents: '1' })
    expect(dustWrites()).toEqual([[21, 'dust_metric', 'size_rank'], [21, 'dust_size', '1']])
    expect(cc.warn).not.toHaveBeenCalled()
  })
})

describe('surface cap', () => {
  it('writes the scene switch, as ChimeraX has one setting for every surface', async () => {
    state.ops.length = 0
    expect((await run(REPR_COMMANDS.surfaceCap, { enable: 'true' })).ok).toBe(true)
    expect(opsNamed('set_node_prop')).toEqual([{ nodeType: 'scene', nodeId: null, prop: 'clip_cap', value: 'true' }])
  })
})

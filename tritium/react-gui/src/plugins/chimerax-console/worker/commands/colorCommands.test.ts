/**
 * @file plugins/chimerax-console/worker/commands/colorCommands.test.ts
 * @description When `color` clears a paint table before adding to it.
 *
 * A colour over the whole molecule hides every entry before it, so the
 * table is cleared first and does not grow each time the molecule is
 * coloured again (a long table made colouring and drawing slow). A colour
 * over part of the molecule, or one that leaves carbons alone, must keep
 * the entries under it.
 *
 * `color bfactor` takes one value range over every atom named, in every
 * model: a range per model would give one value two colours.
 *
 * `color fromatoms` on part of a molecule puts the atoms' entries, limited
 * to the part, first in a painted surface's table; a surface not coloured by
 * paint is left as it is (switching it would recolour the rest of it).
 *
 * `color` on a map named as a model colours its contours, with the
 * transparency (percent) as their opacity.
 *
 * `color zone` gives the map surface the atoms' entries, then the molecule,
 * the atoms and the distance to colour by; a mesh has one colour and is left.
 *
 * The pLDDT colouring an AlphaFold model opens with takes the molecule's own
 * colouring (`$molcol`) when the fetch put a BfacColoring there, and the
 * stepped entries otherwise.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { CmdContext } from '@plugins/console/worker/dialect-api'

const { state } = vi.hoisted(() => ({
  state: {
    ops: [] as { name: string; args: Record<string, unknown> }[],
    /** What the specification means in the molecule. */
    sel: '*',
    /** The B-factors of each molecule's atoms; two molecules when set. */
    bfac: null as Record<number, number[]> | null,
    /** Whether the molecule has a console surface (id 7), and whether it is coloured by paint. */
    withSurface: false,
    surfacePainted: false,
    paintWrites: [] as { op: string; id: number; rows: { selStr: string; colorValue: string }[] }[],
    /** The maps the specification names as models, and what colorMaps was given. */
    maps: [] as { uid: number }[],
    /** The contours of each map drawn as a surface; a map not listed is a mesh. */
    mapSurfaces: {} as Record<number, number[]>,
    mapColors: [] as [number[], string | null, number | null][],
    /** The class of the molecule's own colouring (mol.coloring). */
    molColoring: 'PaintColoring',
  },
}))

const OWNED = new Map([['chx:stick', 1], ['chx:ball', 2], ['chx:sphere', 3], ['chx:cartoon', 4], ['chx:nucl', 5]])

vi.mock('../runOp', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runOp: async (_ctx: unknown, _cc: unknown, name: string, args: Record<string, unknown>) => {
    state.ops.push({ name, args })
    return { ok: true }
  },
}))
vi.mock('../display', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ensureOwned: async () => ({ ok: true, ids: new Map(OWNED) }),
  ownedOn: () => new Map(OWNED),
}))
vi.mock('../paint', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ensurePaint: async () => ({ ok: true }),
  paintCount: () => 3,
  readPaint: async (_ctx: unknown, _cc: unknown, id: number) => (id === 3 ? [{ selStr: '*', colorValue: '#ff0000' }] : null),
  isPaintColoring: () => state.surfacePainted,
  replacePaint: async (_ctx: unknown, _cc: unknown, id: number, rows: { selStr: string; colorValue: string }[]) => {
    state.paintWrites.push({ op: 'replace', id, rows })
    return { ok: true }
  },
  prependPaint: async (_ctx: unknown, _cc: unknown, id: number, rows: { selStr: string; colorValue: string }[]) => {
    state.paintWrites.push({ op: 'prepend', id, rows })
    return { ok: true }
  },
}))
vi.mock('../targets', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  wholeMapsOf: () => state.maps,
  targetsOf: (_ctx: unknown, _s: number, spec: string) => ({
    ok: true,
    targets: state.maps.length > 0 && spec === '#3' ? [] : (state.bfac ? [10, 20] : [10]).map((uid) => ({ obj: { uid, model: uid, name: 'm', className: 'MolCoord' }, sel: state.sel })),
  }),
  forEachAtom: (_ctx: unknown, _s: number, uid: number, _expr: string, visit: (a: { bfac: number; occ: number }) => void) => {
    for (const b of state.bfac?.[uid] ?? []) visit({ bfac: b, occ: 1 })
  },
}))
vi.mock('@renderer/worker/server/services/helpers/sceneResolver', () => ({
  getSceneOrNull: () => ({ getObject: () => ({ coloring: { getClassName: () => state.molColoring } }) }),
}))
vi.mock('../surface', () => ({ surfacesOn: () => (state.withSurface ? [{ id: 7, chain: 'A' }] : []) }))
vi.mock('./mapCommands', () => ({
  mapSurfaceRenderers: (_ctx: unknown, _s: number, uid: number) => state.mapSurfaces[uid] ?? [],
  colorMaps: async (_ctx: unknown, _cc: unknown, maps: { uid: number }[], c: string | null, a: number | null) => {
    state.mapColors.push([maps.map((m) => m.uid), c, a])
    return { ok: true }
  },
}))

import { COLOR_COMMANDS, colorByPlddt, MOLCOL } from './colorCommands'

const ctx = {} as WorkerContext
const cc = { sceneId: 1, viewId: 2, print: vi.fn(), warn: vi.fn() } as unknown as CmdContext

/** Run `color` and return the ops, as `name nodeId`. */
async function color(given: Record<string, string>): Promise<string[]> {
  const cmd = COLOR_COMMANDS.color
  const args = Object.fromEntries(cmd.args.map((a) => [a.name, given[a.name] ?? a.default ?? '']))
  const res = await cmd.run(ctx, args, cc)
  expect(res.ok).toBe(true)
  return state.ops.map((o) => `${o.name} ${o.args.nodeId}`)
}

beforeEach(() => {
  state.ops.length = 0
  state.sel = '*'
  state.bfac = null
  state.withSurface = false
  state.surfacePainted = false
  state.paintWrites.length = 0
  state.maps = []
  state.mapColors.length = 0
  state.mapSurfaces = {}
  state.molColoring = 'PaintColoring'
  vi.mocked(cc.warn).mockClear()
})

describe('color', () => {
  it('clears each renderer before colouring the whole molecule, and keeps the entries otherwise', async () => {
    expect(await color({ objects: '#1', color: 'red', target: 'a' })).toEqual([
      'clear_paint 1', 'add_paint_at 1', 'clear_paint 2', 'add_paint_at 2', 'clear_paint 3', 'add_paint_at 3',
    ])
    state.ops.length = 0
    // Carbons keep their colour under byhetero.
    expect(await color({ objects: '#1', color: 'byhetero', target: 'a' })).not.toContain('clear_paint 1')
    state.ops.length = 0
    state.sel = 'chain A'
    expect(await color({ objects: '/A', color: 'red', target: 'a' })).toEqual(['add_paint_at 1', 'add_paint_at 2', 'add_paint_at 3'])
  })

  it('colours a map named as a model, the transparency percent becoming its opacity', async () => {
    state.maps = [{ uid: 30 }]
    await color({ objects: '#3', color: '#ff0000', transparency: '75' })
    expect(state.mapColors).toEqual([[[30], '#ff0000', 0.25]])
  })
})

describe('color bfactor', () => {
  it('spreads the palette over one range of every atom named, in every model', async () => {
    state.bfac = { 10: [10, 20], 20: [30, 40] }
    const cmd = COLOR_COMMANDS.colorBfactor
    const res = await cmd.run(ctx, Object.fromEntries(cmd.args.map((a) => [a.name, a.name === 'target' ? 'a' : ''])), cc)
    expect(res.ok).toBe(true)
    // The stick renderer of each model: the lowest value blue, the steps from 10 up to 40.
    const entries = (uid: number) => state.ops
      .filter((o) => o.name === 'add_paint_at' && o.args.nodeId === 1)
      .slice(uid === 10 ? 0 : 51, uid === 10 ? 51 : 102)
      .map((o) => [o.args.selection, o.args.color])
    for (const uid of [10, 20]) {
      expect(entries(uid)[0]).toEqual(['*', '#0000ff'])
      expect(entries(uid)[1][0]).toBe('bfac > 10')
      expect(entries(uid)[50]).toEqual(['bfac > 39.4', '#ff0505'])
    }
  })
})

describe('pLDDT colouring of an AlphaFold model', () => {
  it('takes the molecule\'s BfacColoring by $molcol, and steps otherwise', async () => {
    const obj = { uid: 10, model: 1, name: 'm', className: 'MolCoord' }
    /** The cartoon's entries after clearing it. */
    const cartoon = () => state.ops.filter((o) => o.name === 'add_paint_at' && o.args.nodeId === 4).map((o) => [o.args.selection, o.args.color])
    state.molColoring = 'BfacColoring'
    expect((await colorByPlddt(ctx, cc, obj)).ok).toBe(true)
    expect(cartoon()).toEqual([['*', MOLCOL]])
    state.ops.length = 0
    state.molColoring = 'PaintColoring'
    await colorByPlddt(ctx, cc, obj)
    expect(cartoon().length).toBeGreaterThan(1)
    expect(cartoon().some(([, c]) => c === MOLCOL)).toBe(false)
  })
})

describe('color fromatoms', () => {
  it('limits the atoms\' colours to the part named, first in a painted surface, and leaves an unpainted one', async () => {
    state.withSurface = true
    state.sel = 'chain A'
    await color({ objects: '/A', color: 'fromatoms' })
    expect(state.paintWrites).toEqual([])
    expect(cc.warn).toHaveBeenCalledWith(expect.stringContaining('is not painted'))

    state.surfacePainted = true
    await color({ objects: '/A', color: 'fromatoms' })
    expect(state.paintWrites.map((w) => [w.op, w.id, w.rows.map((r) => r.colorValue)])).toEqual([['prepend', 7, ['#ff0000']]])
    expect(state.paintWrites[0].rows[0].selStr).toContain('chain A')
  })
})

describe('color zone', () => {
  it('colours the map surfaces by the atoms named within the distance, and skips a mesh', async () => {
    state.maps = [{ uid: 30 }, { uid: 31 }]
    state.mapSurfaces = { 30: [40] }
    state.sel = 'chain A'
    const cmd = COLOR_COMMANDS.colorZone
    const given: Record<string, string> = { surfaces: '#3', near: '/A', distance: '1.5' }
    const res = await cmd.run(ctx, Object.fromEntries(cmd.args.map((a) => [a.name, given[a.name] ?? a.default ?? ''])), cc)
    expect(res.ok).toBe(true)
    expect(state.paintWrites).toEqual([{ op: 'replace', id: 40, rows: [{ selStr: '*', colorValue: '#ff0000' }] }])
    expect(state.ops.map((o) => [o.args.nodeId, o.args.prop, o.args.value])).toEqual([
      [40, 'target', 'm'], [40, 'sel', 'chain A'], [40, 'colormol_range', '1.5'], [40, 'colormode', 'molecule'],
    ])
    expect(cc.warn).toHaveBeenCalledWith(expect.stringContaining('drawn as a mesh'))
  })
})

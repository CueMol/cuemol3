/**
 * @file plugins/pymol-console/worker/commands/viewCommands.test.ts
 * @description The camera ops PyMOL's view commands run.
 *
 * `set_view` must put back everything `get_view` printed: the rotation,
 * centre, distance, slab and zoom in one `set_view` (whose write order
 * viewXformService.test.ts pins), and the projection
 * through `set_projection`.
 * `zoom` on a selection must frame the atoms of every object it covers as
 * one set, without changing the molecules' own selection. `turn` turns the
 * camera the way PyMOL does, and a recalled `scene` draws the atoms it drew
 * when stored, though a `hide` emptied the renderer since.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const { ops, framed, rendSel, cameras, measurements } = vi.hoisted(() => ({
  ops: [] as { name: string; args: Record<string, unknown> }[],
  framed: [] as unknown[],
  rendSel: { value: '' },
  cameras: [] as string[],
  measurements: [] as { rendId: number; rendName: string; objId: number; objName: string }[],
}))

vi.mock('./names', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./names')>()),
  resolveObjects: () => [],
  resolveRenderers: () => measurements,
  molecules: () => [{ uid: 10, name: 'mol' }],
  moleculeSelections: () => ({
    ok: true,
    items: [{ obj: { uid: 10, name: 'mol' }, selStr: 'resi 10:20' }, { obj: { uid: 11, name: 'lig' }, selStr: 'resi 10:20' }],
    named: false,
  }),
}))
vi.mock('./shown', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./shown')>()),
  renderersOf: () => [{ id: 20, name: 'pym:cartoon' }],
  writeShown: async (_ctx: unknown, _cc: unknown, rendId: number, _name: string, selection: string) => {
    ops.push({ name: 'set_renderer_selection', args: { rendId, selection } })
    return true
  },
}))
vi.mock('./helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./helpers')>()),
  runOp: async (_ctx: unknown, _cc: unknown, name: string, args: Record<string, unknown>) => {
    ops.push({ name, args })
    if (name === 'save_camera') cameras.push(args.name as string)
    return { ok: true }
  },
}))
vi.mock('@renderer/worker/server/services/helpers/sceneResolver', () => ({
  getSceneOrNull: () => ({
    getCameraInfoJSON: () => JSON.stringify(cameras.map((name) => ({ name }))),
    getRenderer: () => ({ getDefsJSON: () => JSON.stringify([{ id: 0, mode: 1, a0: 'A ASP 121 OD1', a1: 'F F6P 338 O3' }]) }),
  }),
}))
vi.mock('@renderer/worker/server/services/props/read', () => ({
  getGenericProps: () => ({ ok: true, entries: [{ key: 'sel', value: rendSel.value }] }),
}))
vi.mock('@renderer/worker/server/services/select/getSelHitCount', () => ({ getSelHitCount: () => ({ count: 30 }) }))
vi.mock('@renderer/worker/server/services/view/framing', () => ({
  framingOf: (_ctx: unknown, _scene: number, _view: number, atoms: unknown) => {
    framed.push(atoms)
    return { center: [1, 2, 3], zoom: 20, slab: 10, diameter: 12 }
  },
  principalAxes: () => null,
  // Marks which slab the camera distance was asked for.
  fitDistanceForSlab: (_ctx: unknown, _view: number, slab: number | null) => (slab === null ? null : slab * 10),
}))

import { VIEW_COMMANDS } from './viewCommands'
import { camToPymol, pymolToCam } from './viewMatrix'
import type { CmdContext } from './types'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

const cc = { sceneId: 1, viewId: 2, cwd: '/', print: vi.fn(), warn: vi.fn() } as unknown as CmdContext

function command(name: string) {
  const c = VIEW_COMMANDS.find((x) => x.name === name)
  if (!c) throw new Error(`no ${name}`)
  return c
}

beforeEach(() => {
  ops.length = 0
})

describe('view commands', () => {
  it('set_view restores the whole camera, projection included', async () => {
    const cam = {
      quat: { a: 1, x: 0, y: 0, z: 0 },
      center: [8.6, 10, 7.1] as [number, number, number],
      distance: 800,
      slab: 1000,
      zoom: 9.93,
      perspective: false,
    }
    const matrix = camToPymol(cam)
    const text = `(${matrix.join(', ')})`
    // What PyMOL's 18 numbers mean here; the command must write all of it.
    const want = pymolToCam(matrix)

    const res = await command('set_view').run({} as WorkerContext, { view: text, animate: '0', quiet: '1', hand: '1' }, cc)

    expect(res.ok).toBe(true)
    expect(ops.map((o) => o.name)).toEqual(['set_view', 'set_projection'])
    expect(ops[0].args).toEqual({
      rotation: [want.quat.a, want.quat.x, want.quat.y, want.quat.z],
      center: want.center,
      distance: want.distance,
      slab: want.slab,
      zoom: want.zoom,
      fitSlab: null,
      objId: null,
    })
    expect(ops[1].args).toEqual({ perspective: false })
  })

  it('zoom frames a selection over every object it covers, as one, without setting the selection', async () => {
    framed.length = 0
    const res = await command('zoom').run(
      {} as WorkerContext,
      { selection: 'resi 10-20', buffer: '2', state: '0', complete: '0', animate: '0' },
      cc,
    )

    expect(res.ok).toBe(true)
    expect(framed).toEqual([[{ objId: 10, sel: 'resi 10:20' }, { objId: 11, sel: 'resi 10:20' }]])
    // One camera write; the molecules' own selection is not touched. buffer widens it a side.
    // The distance is the one for the slab written (diameter + 2 * buffer = 16),
    // not for the framing's depth (10): a deep enough slab moves the camera back.
    expect(ops).toEqual([
      { name: 'set_view', args: expect.objectContaining({ center: [1, 2, 3], zoom: 24, slab: 16, distance: 160, rotation: null }) },
    ])
  })

  it('zoom on a measurement frames the atoms it measures, not its whole molecule', async () => {
    framed.length = 0
    measurements.push({ rendId: 30, rendName: 'pol_cont', objId: 10, objName: 'mol' })
    await command('zoom').run({} as WorkerContext, { selection: 'pol_cont', buffer: '0', state: '0', complete: '0', animate: '0' }, cc)
    measurements.length = 0
    expect(framed).toEqual([[{ objId: 10, sel: 'A.121.OD1 or F.338.O3' }]])
  })

  it('turn rotates the scene the other way from rotate_view (PyMOL turns the camera)', async () => {
    await command('turn').run({} as WorkerContext, { axis: 'y', angle: '30' }, cc)
    expect(ops).toEqual([{ name: 'rotate_view', args: { axis: 'y', angle: -30 } }])
  })

  it('scene recall puts back what each console renderer drew when stored', async () => {
    const args = (key: string, action: string) => ({ key, action, message: '', view: '1', color: '1', active: '1', rep: '1', frame: '1', animate: '0', new_key: '', hide_key: '1' })
    rendSel.value = 'protein'
    await command('scene').run({} as WorkerContext, args('001', 'store'), cc)
    // A hide since emptied the renderer (repCommands.ts hideOwned).
    rendSel.value = 'none'
    ops.length = 0
    await command('scene').run({} as WorkerContext, args('001', 'recall'), cc)
    expect(ops).toContainEqual({ name: 'set_renderer_selection', args: { rendId: 20, selection: 'protein' } })
  })
})

/**
 * @file plugins/pymol-console/worker/commands/colorCommands.test.ts
 * @description What `spectrum` and `set_color` turn PyMOL's arguments into.
 *
 * `spectrum` reads PyMOL's palettes as the colours spread over the value,
 * and colours only the atoms of the selection (the atoms' own colours, which
 * a later `color` over part of them leaves as they are); `set_color` has to
 * read PyMOL's two number ranges the way PyMOL does.
 */

import { describe, it, expect, vi } from 'vitest'

const { ops } = vi.hoisted(() => ({ ops: [] as { name: string; args: Record<string, unknown> }[] }))
vi.mock('./names', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./names')>()),
  moleculeSelections: () => ({ ok: true, items: [{ obj: { uid: 10, name: 'mol' }, selStr: 'resi 10:20' }], named: false }),
}))
vi.mock('./helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./helpers')>()),
  runOp: async (_ctx: unknown, _cc: unknown, name: string, args: Record<string, unknown>) => {
    ops.push({ name, args })
    return { ok: true }
  },
}))

import { COLOR_COMMANDS, parseRgb, planSpectrum } from './colorCommands'
import type { CmdContext } from './types'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

describe('spectrum', () => {
  it.each([
    ['b', 'blue_red', { by: 'b', colors: ['#0000ff', '#ff0000'] }],
    ['q', 'blue white red', { by: 'q', colors: ['#0000ff', '#ffffff', '#ff0000'] }],
    ['count', 'rainbow', { by: 'count', colors: ['#0000ff', '#00ffff', '#00ff00', '#ffff00', '#ff8000', '#ff0000'] }],
  ])('draws %s with %s', (expr, palette, expected) => {
    expect(planSpectrum(expr, palette)).toEqual(expected)
  })

  it.each([
    ['b', 'blue_notacolour_red'],
    ['pc', 'rainbow'],
  ])('refuses %s with %s', (expr, palette) => {
    expect(planSpectrum(expr, palette)).toHaveProperty('error')
  })

  it('colours the atoms of the selection only, per molecule, as their own colours', async () => {
    const cc = { sceneId: 1, viewId: 2, print: vi.fn(), warn: vi.fn() } as unknown as CmdContext
    const spectrum = COLOR_COMMANDS.find((c) => c.name === 'spectrum')
    const res = await spectrum?.run({} as WorkerContext, { expression: 'count', palette: 'blue_red', selection: 'resi 10-20', minimum: '', maximum: '', byres: '0', quiet: '1', interpolation: 'rgb' }, cc)
    expect(res?.ok).toBe(true)
    expect(ops).toEqual([{
      name: 'set_atom_colors_by',
      args: { objId: 10, selection: 'resi 10:20', by: 'count', colors: '#0000ff,#ff0000', minimum: null, maximum: null, perChain: false },
    }])
  })
})

describe('set_color', () => {
  it('reads 0-1 and 0-255 lists, and hex', () => {
    expect(parseRgb('[1.0, 0.5, 0.0]')).toBe('#ff8000')
    // Any value above 1 means the whole list is 0-255.
    expect(parseRgb('[255, 128, 0]')).toBe('#ff8000')
    expect(parseRgb('0xFF8000')).toBe('#ff8000')
    expect(parseRgb('[1, 2]')).toBeNull()
  })
})

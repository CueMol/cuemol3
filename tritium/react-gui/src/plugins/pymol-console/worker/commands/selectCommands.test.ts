/**
 * @file plugins/pymol-console/worker/commands/selectCommands.test.ts
 * @description `select` never stores a name that refers to itself.
 *
 * `select water, solvent` translates to CueMol's own `water`, so stored as it
 * is the name would be defined as itself, which recursed until the app
 * crashed. The name's current meaning is spelled out instead -- and only
 * where it is a reference: the translator parenthesises every reference, so
 * the `A` of `chain A` is never touched.
 */

import { describe, it, expect } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import { inlineOwnName } from './selectCommands'

const defs: Record<string, string> = { water: 'rprop type=water', sele: 'chain A' }
const ctx = {
  styleMgr: { getStrData: (_cat: string, name: string) => defs[name] ?? '' },
} as unknown as WorkerContext

describe('select: a name that refers to itself', () => {
  it('spells out the current meaning of its own name, and nothing else', () => {
    expect(inlineOwnName(ctx, 1, 'water', 'water')).toBe('(rprop type=water)')
    expect(inlineOwnName(ctx, 1, 'sele', '(sele) and (resi 1:10)')).toBe('((chain A)) and (resi 1:10)')
    expect(inlineOwnName(ctx, 1, 'A', '(chain A) and (resi 1)')).toBe('(chain A) and (resi 1)')
    expect(inlineOwnName(ctx, 1, 'fresh', '(fresh) or (resi 1)')).toBe('(none) or (resi 1)')
  })
})

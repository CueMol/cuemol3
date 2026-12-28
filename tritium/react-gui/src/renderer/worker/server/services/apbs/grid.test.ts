/**
 * @file worker/server/services/apbs/grid.test.ts
 * @description The grid is measured through `mol.sel`, outside any undo
 * transaction, so the user's selection has to come back whatever happens.
 */

import { describe, it, expect } from 'vitest'
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord'
import type { MolSelection } from '@cuemol/core/src/wrappers/MolSelection'
import { fakeObject } from '@renderer/worker/testing'
import { computeGrid } from './grid'

describe('computeGrid', () => {
  it('puts back the selection it borrowed, an empty one included, even when measuring throws', () => {
    const gridSel = { grid: true }
    for (const original of [{ user: true }, null]) {
      const measuredWith: unknown[] = []
      const mol = fakeObject({
        extra: {
          sel: original,
          getBoundBoxMin: () => {
            measuredWith.push(mol.sel)
            return { x: 0, y: 0, z: 0 }
          },
          getBoundBoxMax: () => {
            throw new Error('no box')
          },
        },
      })
      expect(() => computeGrid(mol as unknown as MolCoord, gridSel as unknown as MolSelection, 1)).toThrow('no box')
      expect(measuredWith).toEqual([gridSel])
      expect(mol.sel).toBe(original)
    }
  })
})

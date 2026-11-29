/**
 * @file renderer/worker/server/services/view/framing.test.ts
 * @description The principal-axes solver `orient` over several objects uses.
 *
 * `orientView` in C++ works on one molecule; across objects the moments are
 * diagonalised here. What must hold: the eigenvectors really are the
 * matrix's (A v = lambda v), so the largest spread lands on the screen's x.
 */

import { describe, it, expect } from 'vitest'
import { symmetricEigen } from './framing'

describe('symmetricEigen', () => {
  it('returns eigenpairs of a symmetric matrix', () => {
    const m = [
      [4, 1, 2],
      [1, 3, 0.5],
      [2, 0.5, 6],
    ]
    const { values, vecs } = symmetricEigen(m)
    for (let k = 0; k < 3; k++) {
      const v = [vecs[0][k], vecs[1][k], vecs[2][k]]
      for (let i = 0; i < 3; i++) {
        const av = m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2]
        expect(av).toBeCloseTo(values[k] * v[i], 9)
      }
    }
    expect(values.reduce((a, b) => a + b, 0)).toBeCloseTo(13, 9)
  })
})

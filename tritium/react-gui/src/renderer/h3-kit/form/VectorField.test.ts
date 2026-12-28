/**
 * @file h3-kit/form/VectorField.test.ts
 * @description The text form VectorField reads and rewrites: what C++
 * `qlib::Vector4D::toString()` emits.
 */
import { describe, expect, it } from 'vitest'
import { formatVector, parseVector } from '@renderer/h3-kit/form'

describe('parseVector / formatVector (qlib::Vector4D string form)', () => {
  it('round-trips 3- and 4-component vectors, preserving the component count', () => {
    expect(parseVector('(1,2,3)')).toEqual([1, 2, 3])
    expect(parseVector('(1,2,3,4)')).toEqual([1, 2, 3, 4])
    expect(formatVector([1, 2, 3])).toBe('(1,2,3)')
    expect(formatVector([1, 2, 3, 4])).toBe('(1,2,3,4)')
  })

  it('accepts the real-number and whitespace forms C++ emits', () => {
    expect(parseVector('(0.5,-1.25,3)')).toEqual([0.5, -1.25, 3])
    expect(parseVector(' (1, 2, 3) ')).toEqual([1, 2, 3])
  })

  it('rejects anything that is not a 3/4-component tuple', () => {
    for (const bad of ['', '1,2,3', '(1,2)', '(1,2,3,4,5)', '(a,b,c)']) {
      expect(parseVector(bad), bad).toBeNull()
    }
  })
})

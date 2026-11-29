/**
 * @file plugins/pymol-console/worker/commands/pseudoatomCommands.test.ts
 * @description The PDB record `pseudoatom` loads its atom from.
 *
 * The atom reaches CueMol through its PDB reader, which reads fixed
 * columns; a field off by one moves the point or renames the atom without
 * any error.
 */

import { describe, it, expect } from 'vitest'
import { hetatmRecord } from './pseudoatomCommands'

describe('the pseudoatom record', () => {
  it('puts each field in its PDB columns', () => {
    const line = hetatmRecord({ name: 'PS1', resn: 'PSD', chain: 'P', resi: 1, pos: [-10, 0.5, 123.456], b: 40, q: 1 })
    expect(line.slice(0, 6)).toBe('HETATM')
    expect(line.slice(12, 16)).toBe(' PS1')
    expect(line.slice(17, 20)).toBe('PSD')
    expect(line.slice(21, 22)).toBe('P')
    expect(line.slice(22, 26)).toBe('   1')
    expect([line.slice(30, 38), line.slice(38, 46), line.slice(46, 54)].map(Number)).toEqual([-10, 0.5, 123.456])
    expect(Number(line.slice(54, 60))).toBe(1)
    expect(Number(line.slice(60, 66))).toBe(40)
  })
})

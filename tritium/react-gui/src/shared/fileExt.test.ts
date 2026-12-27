/**
 * @file shared/fileExt.test.ts
 * @description Pins suffix matching against declared extensions.
 *
 * Readers declare multi-dot extensions (`"*.pdb; *.ent; *.pdb.gz"`). Taking a
 * path's last dot-segment reduced `1crn.pdb.gz` to `gz`, which matches no
 * reader -- so the file fell through to whatever the no-match branch did.
 */

import { describe, it, expect } from 'vitest'
import { hasExt, matchExtLength, parseExtList } from './fileExt'

describe('parseExtList', () => {
    it('strips the glob prefix or dot, normalises case and spacing, and drops empty entries', () => {
        expect(parseExtList('*.pdb; .ent;;  ;*.PDB.GZ;cif')).toEqual(['pdb', 'ent', 'pdb.gz', 'cif'])
    })
})

describe('hasExt', () => {
    it.each([
        ['a multi-dot extension', '/tmp/1crn.pdb.gz', 'pdb.gz', true],
        ['a plain extension', '/tmp/1crn.pdb', 'pdb', true],
        ['either case, and a glob pattern', '/tmp/1CRN.PDB.GZ', '*.pdb.gz', true],
        ['a different extension', '/tmp/1crn.cif', 'pdb', false],
        // "mypdb" must not count as ".pdb".
        ['a bare substring', '/tmp/mypdb', 'pdb', false],
        ['a dot in a parent directory', '/Users/me/v1.2/output', 'pdb', false],
    ])('%s', (_what, filePath, ext, expected) => {
        expect(hasExt(filePath, ext)).toBe(expected)
    })
})

describe('matchExtLength', () => {
    it('reports the longest matching extension so the most specific wins', () => {
        // A reader claiming pdb.gz must beat one claiming only gz.
        expect(matchExtLength('/tmp/1crn.pdb.gz', ['gz'])).toBe(2)
        expect(matchExtLength('/tmp/1crn.pdb.gz', ['pdb', 'ent', 'pdb.gz'])).toBe(6)
    })

    it('reports 0 when nothing matches', () => {
        expect(matchExtLength('/tmp/1crn.xyz', ['pdb', 'cif'])).toBe(0)
        expect(matchExtLength('/tmp/1crn.xyz', [])).toBe(0)
    })
})

/**
 * @file plugins/pymol-console/worker/callForm.test.ts
 * @description The Python call of a dotted command reads as the command.
 *
 * `util.cbag('ligand')` is Python in PyMOL; the console has no Python, but
 * for a dotted command it has, the call means the same command. What must
 * hold: the string literals lose their quotes, keyword arguments keep their
 * names, a comma inside a quoted selection does not split it, and anything
 * else (a command the console lacks, a non-dotted name) is left alone.
 */

import { describe, it, expect } from 'vitest'
import { fromCallForm } from './callForm'

const names = ['util.cbag', 'util.cbc', 'color']

describe('the call form of a dotted command', () => {
  it('reads the arguments as the command line, and leaves anything else alone', () => {
    expect(fromCallForm("util.cbag('resi 1, 2 and chain A')", names)).toBe('util.cbag resi 1, 2 and chain A')
    expect(fromCallForm('util.cbc(selection="chain A", quiet=0)', names)).toBe('util.cbc selection=chain A, quiet=0')
    expect(fromCallForm('util.cbc()', names)).toBe('util.cbc')
    expect(fromCallForm("util.ss('x')", names)).toBeNull()
    expect(fromCallForm("color('red')", names)).toBeNull()
    expect(fromCallForm("cmd.space('cmyk')", names)).toBe('space cmyk')
  })
})

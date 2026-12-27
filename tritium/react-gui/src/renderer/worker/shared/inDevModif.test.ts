/**
 * @file worker/shared/inDevModif.test.ts
 * @description The C++ InDevEvent OUTPUT modifier bits and their mirror in
 * worker/shared/inDevModif.ts are the same set with the same values, plus
 * the decodeClick helper.
 *
 * The click handlers gate on these bits (LBTN gate, RBTN context-menu
 * branch, SHIFT extend-select) and nothing at compile time ties the mirror
 * to `src/qsys/InDevEvent.hpp`, so the header is read as text here.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as mirror from '@renderer/worker/shared/inDevModif'
import { INDEV_LBTN, decodeClick } from '@renderer/worker/shared/inDevModif'

describe('inDevModif bits (mirror of InDevEvent.hpp)', () => {
    it('are exactly the modifier enumerators of the C++ header, value for value', () => {
        // Vitest runs with cwd at the react-gui package root.
        const header = readFileSync(resolve(process.cwd(), '../../src/qsys/InDevEvent.hpp'), 'utf8')
        const block = /\/\/\/ Event modifiers\s*enum\s*\{([\s\S]*?)\}/.exec(header)?.[1] ?? ''
        const cxx = Object.fromEntries(
            [...block.matchAll(/\b(INDEV_\w+)\s*=\s*\(\s*1\s*<<\s*(\d+)\s*\)/g)].map((m) => [m[1], 1 << Number(m[2])]),
        )
        // Every enumerator of the block was read: one written another way
        // must fail here instead of dropping out of the comparison.
        expect(Object.keys(cxx)).toEqual([...block.matchAll(/\bINDEV_\w+/g)].map((m) => m[0]))
        expect(Object.keys(cxx).length).toBeGreaterThan(0)

        const ts = Object.fromEntries(Object.entries(mirror).filter(([name]) => name.startsWith('INDEV_')))
        expect(ts).toEqual(cxx)
    })
})

describe('decodeClick', () => {
    it('extracts x / y / mod from the event payload', () => {
        expect(decodeClick({ obj: { x: 3, y: 4, mod: INDEV_LBTN } })).toEqual({
            x: 3,
            y: 4,
            mod: 8,
        })
    })

    it('returns null when any field is missing', () => {
        expect(decodeClick({ obj: { x: 3, y: 4 } })).toBeNull()
        expect(decodeClick({ obj: {} })).toBeNull()
        expect(decodeClick(null)).toBeNull()
        expect(decodeClick(undefined)).toBeNull()
    })

    it('treats 0 coordinates / mod as present (not missing)', () => {
        expect(decodeClick({ obj: { x: 0, y: 0, mod: 0 } })).toEqual({ x: 0, y: 0, mod: 0 })
    })
})

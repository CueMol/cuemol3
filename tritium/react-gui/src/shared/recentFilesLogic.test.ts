/**
 * Unit test for shared/recentFilesLogic.ts dedup / cap semantics.
 *
 * The persistence side (main/recentFiles.ts) is a thin wrapper around
 * these pure helpers + electron-store + fs.existsSync; covering the
 * logic here is sufficient to pin the contract.
 */
import { describe, it, expect } from 'vitest'
import { addToRecents, MAX_RECENTS } from '@shared/recentFilesLogic'

describe('shared/recentFilesLogic', () => {
    it('inserts a new entry at the head without mutating the input', () => {
        const a: ReturnType<typeof addToRecents> = [{ path: '/a.pdb', ftype: 'obj' }]
        const b = addToRecents(a, { path: '/b.qsc', ftype: 'scene' })
        expect(b).toEqual([
            { path: '/b.qsc', ftype: 'scene' },
            { path: '/a.pdb', ftype: 'obj' },
        ])
        expect(a).toEqual([{ path: '/a.pdb', ftype: 'obj' }])
    })

    it('promotes an existing path to the head, taking the new ftype and readerName', () => {
        // Dedup is by path alone: the re-added entry replaces the old one.
        let list = addToRecents([], { path: '/a.pdb', ftype: 'scene', readerName: 'pdb' })
        list = addToRecents(list, { path: '/b.qsc', ftype: 'scene' })
        list = addToRecents(list, { path: '/a.pdb', ftype: 'obj', readerName: 'mmcif' })
        expect(list).toEqual([
            { path: '/a.pdb', ftype: 'obj', readerName: 'mmcif' },
            { path: '/b.qsc', ftype: 'scene' },
        ])
    })

    it('caps the list at MAX_RECENTS, dropping the oldest', () => {
        let list: ReturnType<typeof addToRecents> = []
        for (let i = 0; i < MAX_RECENTS + 3; i++) {
            list = addToRecents(list, { path: `/p${i}.pdb`, ftype: 'obj' })
        }
        expect(list.length).toBe(MAX_RECENTS)
        // Newest first; the first three insertions should have been evicted.
        expect(list[0].path).toBe(`/p${MAX_RECENTS + 2}.pdb`)
        expect(list[list.length - 1].path).toBe('/p3.pdb')
    })

    it('ignores empty paths', () => {
        const list = addToRecents([{ path: '/a.pdb', ftype: 'obj' }], { path: '', ftype: 'obj' })
        expect(list).toEqual([{ path: '/a.pdb', ftype: 'obj' }])
    })
})

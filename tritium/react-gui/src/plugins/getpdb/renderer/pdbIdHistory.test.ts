import { describe, it, expect, beforeEach } from 'vitest'
import {
    STORAGE_KEY,
    MAX_ENTRIES,
    getHistory,
    pushHistory,
    MAX_ENTRY_LENGTH,
} from './pdbIdHistory'

describe('pdbIdHistory', () => {
    beforeEach(() => {
        globalThis.localStorage.clear()
    })

    it('deduplicates: re-pushing an existing value moves it to the front', () => {
        pushHistory('1mbn')
        pushHistory('6vxx')
        pushHistory('1mbn')
        expect(getHistory()).toEqual(['1mbn', '6vxx'])
    })

    it('keeps searched keywords alongside IDs; skips blank and over-long input', () => {
        pushHistory('')
        pushHistory('   ')
        pushHistory('x'.repeat(MAX_ENTRY_LENGTH + 1))
        pushHistory('  photosystem   I ')   // whitespace collapsed
        pushHistory('emd_11638')            // canonical EMDB form
        expect(getHistory()).toEqual(['EMD-11638', 'photosystem I'])
    })

    it('caps at MAX_ENTRIES', () => {
        // Generate MAX_ENTRIES + 5 unique 4-char PDB IDs (digit + 3 alnum).
        const charset = '0123456789abcdefghijklmnop'
        const pdbids = Array.from({ length: MAX_ENTRIES + 5 }, (_, i) => {
            const a = String(i % 10)
            const b = charset[Math.floor(i / 10) % charset.length]
            const c = charset[(Math.floor(i / 10) + 1) % charset.length]
            const d = charset[(Math.floor(i / 10) + 2) % charset.length]
            return `${a}${b}${c}${d}`
        })
        for (const id of pdbids) pushHistory(id)
        const hist = getHistory()
        expect(hist.length).toBe(MAX_ENTRIES)
        // Most recently pushed appears first.
        expect(hist[0]).toBe(pdbids[pdbids.length - 1])
    })

    it('filters out malformed entries when reading (defense against corrupt storage)', () => {
        // Manually write a payload mixing valid entries and garbage.
        globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify([
            '1mbn',
            123,           // not a string
            null,          // not a string
            '',            // blank
            'photosystem I',
        ]))
        expect(getHistory()).toEqual(['1mbn', 'photosystem I'])
    })
})

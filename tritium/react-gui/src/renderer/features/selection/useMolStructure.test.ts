/**
 * @file features/selection/useMolStructure.test.ts
 * @description Which replies of a lazy fetch reach the cache: one asked for
 * before the molecule changed does not, while an object event in between
 * (a renderer added, the selection set) must not lose the reply.
 */

import { describe, it, expect, vi } from 'vitest'
import { act } from 'react'

const events = vi.hoisted(() => ({ handler: () => undefined as unknown }))
vi.mock('@renderer/hooks/cuemol/useCueMolEventListener', () => ({
    useCueMolEventListener: (o: { handler: () => unknown }) => { events.handler = o.handler as never },
}))

import { useMolStructure } from '@renderer/features/selection/useMolStructure'
import { makeRenderHook, flushPromises } from '@renderer/__test__/helpers/testHarness'

function setup() {
    const replies: ((residues: unknown[]) => void)[] = []
    const cm = {
        invokeService: vi.fn((name: string) =>
            name === 'getMolResidues'
                ? new Promise((res) => replies.push((residues) => res({ ok: true, residues })))
                : Promise.resolve({ ok: true, chains: [{ name: 'A' }] })),
    }
    const opts = { cm: cm as never, sceneId: 1, molId: 10 }
    const h = makeRenderHook(() => useMolStructure(opts))
    return { h, opts, replies }
}

describe('useMolStructure', () => {
    it('drops the residues of the molecule shown before, and keeps the new fetch', async () => {
        const { h, opts, replies } = setup()
        act(() => { void h.result.loadResidues('A') })
        opts.molId = 11
        h.rerender()
        act(() => { void h.result.loadResidues('A') })
        await act(async () => { replies[0]([{ index: '1' }]) })
        expect(h.result.residuesByChain.size).toBe(0)
        // The old reply did not unregister the new fetch: asking again shares it.
        act(() => { void h.result.loadResidues('A') })
        expect(replies).toHaveLength(2)
        await act(async () => { replies[1]([{ index: '2' }]) })
        expect(h.result.residuesByChain.get('A')).toEqual([{ index: '2' }])
        h.unmount()
    })

    it('keeps a reply that an object event overtook', async () => {
        const { h, replies } = setup()
        await flushPromises()
        act(() => { void h.result.loadResidues('A') })
        await act(async () => { events.handler() })
        await act(async () => { replies[0]([{ index: '1' }]) })
        expect(h.result.residuesByChain.get('A')).toEqual([{ index: '1' }])
        h.unmount()
    })
})

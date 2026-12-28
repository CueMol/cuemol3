/**
 * Pin the contract of `useMolSequenceData`:
 *
 *   - on mount with a sceneId: a single invokeService('getSeqPanelData',
 *     { sceneId }) call (no per-mol/per-chain fan-out -- the worker
 *     does the iteration so the renderer pays one IPC round trip per
 *     refresh, not N x M).
 *   - rows is the worker's `rows` field verbatim.
 *
 *   - a `sel` change refetches that molecule alone, and which reply wins
 *     when it overlaps a full fetch or another molecule's refetch.
 *
 * The event subscription is stubbed; tests call the captured handler.
 */

import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

void React

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))
const objectEvents = vi.hoisted(() => ({ fire: (_args: unknown): void => undefined }))
vi.mock('@renderer/hooks/cuemol/useCueMolEventListener', () => ({
    useCueMolEventListener: (opts: { srcMask: number; handler: (args: unknown) => void }) => {
        if (opts.srcMask === SEM_OBJECT) objectEvents.fire = opts.handler
    },
}))

import { act } from 'react'
import { SEM_ADDED, SEM_OBJECT, SEM_PROPCHG } from '@renderer/event'
import { useMolSequenceData } from './useMolSequenceData'
import { makeRenderHook, flushPromises } from '@renderer/__test__/helpers/testHarness'

interface MockRow {
    molUid: number
    molName: string
    chainName: string
    residues: Array<{ index: string; name: string; single: string; sel: boolean }>
}

function makeCm(rowsByCall: MockRow[] | ((args: Record<string, unknown>) => MockRow[])) {
    // The hook calls the plugin's own service, so the mock answers the
    // plugin lane: (pluginId, name, args).
    const invokePluginService = vi.fn(
        (_pluginId: string, name: string, args: Record<string, unknown>) => {
            if (name === 'getSeqPanelData') {
                const rows = typeof rowsByCall === 'function' ? rowsByCall(args) : rowsByCall
                return Promise.resolve({ rows })
            }
            return Promise.resolve(null)
        },
    )
    return { invokePluginService } as unknown as Parameters<typeof useMolSequenceData>[0]['cm']
}

/** The (name, args) pairs the hook sent to its own worker services. */
function pluginCalls(cm: unknown): Array<[string, Record<string, unknown>]> {
    const mock = (cm as { invokePluginService: ReturnType<typeof vi.fn> }).invokePluginService
    return mock.mock.calls.map((c) => [c[1], c[2]] as [string, Record<string, unknown>])
}

/** One chain per molecule; `sel` tells which reply the row came from. */
const row = (molUid: number, sel: boolean): MockRow => ({
    molUid, molName: `mol${molUid}`, chainName: 'A',
    residues: [{ index: '1', name: 'MET', single: 'M', sel }],
})

/** A cm whose replies stay pending until the test sends them, by request order. */
function makePendingCm() {
    const replies: Array<(rows: MockRow[]) => void> = []
    const cm = {
        invokePluginService: vi.fn(() => new Promise((resolve) => {
            replies.push((rows) => resolve({ rows }))
        })),
    } as unknown as Parameters<typeof useMolSequenceData>[0]['cm']
    return {
        cm,
        async reply(nth: number, rows: MockRow[]): Promise<void> {
            replies[nth](rows)
            await flushPromises()
        },
    }
}

const changeSel = (molUid: number): void => act(() => {
    objectEvents.fire({ evtType: SEM_PROPCHG, obj: { target_uid: molUid, propname: 'sel' } })
})

const selByMol = (rows: MockRow[]): Array<[number, boolean]> =>
    rows.map((r) => [r.molUid, r.residues[0].sel])

describe('useMolSequenceData', () => {
    beforeEach(() => vi.clearAllMocks())

    it('issues exactly one getSeqPanelData call per refresh (no fan-out)', async () => {
        const cm = makeCm([
            {
                molUid: 11, molName: '1CRN', chainName: 'A',
                residues: [{ index: '1', name: 'MET', single: 'M', sel: false }],
            },
            {
                molUid: 22, molName: '4bi3', chainName: 'B',
                residues: [{ index: '1', name: 'ALA', single: 'A', sel: true }],
            },
        ])
        const handle = makeRenderHook(() => useMolSequenceData({ cm, sceneId: 100 }))
        await flushPromises()

        const calls = pluginCalls(cm)
        // Exactly one IPC -- this is the contract that protects against
        // re-introducing the N+1 fan-out.
        expect(calls).toHaveLength(1)
        expect(calls[0][0]).toBe('getSeqPanelData')
        expect(calls[0][1]).toEqual({ sceneId: 100 })

        expect(handle.result.rows).toHaveLength(2)
        expect(handle.result.rows[0].chainName).toBe('A')
        expect(handle.result.rows[1].residues[0].sel).toBe(true)
        handle.unmount()
    })

    it('refetch() re-issues a single bulk call', async () => {
        let nthCall = 0
        const cm = makeCm(() => {
            nthCall++
            return [
                {
                    molUid: 11, molName: '1CRN', chainName: 'A',
                    residues: [{
                        index: '1', name: 'MET', single: 'M',
                        // Flip sel between calls to prove rows update.
                        sel: nthCall === 2,
                    }],
                },
            ]
        })
        const handle = makeRenderHook(() => useMolSequenceData({ cm, sceneId: 100 }))
        await flushPromises()
        expect(handle.result.rows[0].residues[0].sel).toBe(false)
        handle.result.refetch()
        await flushPromises()
        expect(handle.result.rows[0].residues[0].sel).toBe(true)
        const calls = pluginCalls(cm)
        expect(calls.filter((c) => c[0] === 'getSeqPanelData')).toHaveLength(2)
        handle.unmount()
    })

    it('a sel change refetches one molecule without discarding other pending replies', async () => {
        const { cm, reply } = makePendingCm()
        const handle = makeRenderHook(() => useMolSequenceData({ cm, sceneId: 100 }))
        changeSel(11)
        changeSel(22)
        expect(pluginCalls(cm).map((c) => c[1])).toEqual([
            { sceneId: 100 },
            { sceneId: 100, molIds: [11] },
            { sceneId: 100, molIds: [22] },
        ])

        // One partial reply lands before the full one, the other after it.
        await reply(1, [row(11, true)])
        await reply(0, [row(11, false), row(22, false), row(33, false)])
        expect(handle.result.loading).toBe(false)
        await reply(2, [row(22, true)])
        expect(selByMol(handle.result.rows)).toEqual([[11, true], [22, true], [33, false]])
        handle.unmount()
    })

    it('a full fetch discards the partial refetches sent before it', async () => {
        const { cm, reply } = makePendingCm()
        const handle = makeRenderHook(() => useMolSequenceData({ cm, sceneId: 100 }))
        await reply(0, [row(11, false)])
        changeSel(11)
        act(() => { objectEvents.fire({ evtType: SEM_ADDED, obj: { target_uid: 22 } }) })
        await reply(2, [row(11, false), row(22, false)])
        await reply(1, [row(11, true)])
        expect(selByMol(handle.result.rows)).toEqual([[11, false], [22, false]])
        handle.unmount()
    })
})

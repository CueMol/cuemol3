/**
 * Degrade-detection tests for `cameraVisFlags` (worker service backing the
 * camera "Edit visibility flags" editor, UXP `tools/visflagset-edit-dlg`).
 *
 * Pins the wire contract:
 *   - getCameraVisFlags enumerates every object / renderer (scene tree) and
 *     cross-references the camera's stored set (`getVisSetJSON`): `included`
 *     reflects set membership, `visible` is the stored flag when included and
 *     the live flag otherwise;
 *   - setCameraVisFlags rebuilds the set (clearVisSettings then visAppend the
 *     included rows only, with the per-row isObj flag);
 *   - missing camera -> { ok: false }.
 */

import { describe, it, expect, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

vi.mock('@renderer/worker/server/services/helpers/sceneResolver', () => ({
    getSceneOrNull: (ctx: { __scene?: unknown }) => ctx.__scene ?? null,
}))
vi.mock('@renderer/worker/server/services/withUndoTxn', () => ({
    undoTxnResult: (_scene: unknown, _label: string, fn: () => void) => fn(),
}))
vi.mock('@renderer/worker/shared/sceneTreeTypes', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>()
    // One object (uid 11) with one child renderer (uid 21).
    const tree = {
        id: 0, name: 'scene', type: 'scene', className: '', visible: true,
        children: [
            {
                id: 11, name: '1CRN', type: 'object', className: 'MolCoord', visible: true,
                children: [
                    { id: 21, name: 'rend1', type: 'renderer', className: 'cartoon', visible: true, children: [] },
                ],
            },
        ],
    }
    return { ...actual, parseSceneTreeJSON: () => tree }
})

// A node's recorded path is its uid here; uid 99 names no node.
vi.mock('@renderer/worker/server/actions/serviceOps', () => ({
    recordOp: vi.fn(),
    recordedNodePath: (_ctx: unknown, _sceneId: number, id: number) => (id === 99 ? null : `node${id}`),
}))

import { services } from '@renderer/worker/server/services/camera/camera.service'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { okOf } from '@renderer/worker/testing'

const { getCameraVisFlags, setCameraVisFlags } = services

function makeCam(visSetJSON: string) {
    const clearVisSettings = vi.fn()
    const visAppend = vi.fn()
    const visRemove = vi.fn()
    const cam = {
        getVisSetJSON: () => visSetJSON,
        clearVisSettings,
        visAppend,
        visRemove,
    }
    return { cam, clearVisSettings, visAppend }
}

function makeCtx(cam: unknown): WorkerContext {
    const scene = {
        getCameraRef: () => cam,
        getSceneDataJSON: () => '[]',
    }
    return { __scene: scene } as unknown as WorkerContext
}

describe('cameraVisFlags.getCameraVisFlags', () => {
    it('enumerates objects/renderers and merges the stored set', () => {
        // uid 11 captured with visible=false; uid 21 not captured.
        const { cam } = makeCam(
            JSON.stringify({ '11': { uid: 11, type: 'object', include: true, visible: false } }),
        )
        const res = okOf(getCameraVisFlags(makeCtx(cam), { sceneId: 1, cameraName: 'cam1' }))
        expect(res.ok).toBe(true)
        expect(res.entries).toEqual([
            // `visible` is the stored state of an included row; `currentVisible`
            // is the scene's own (what Capture records).
            { tgtId: 11, tgtName: '1CRN', isObj: true, included: true, visible: false, currentVisible: true, depth: 0 },
            { tgtId: 21, tgtName: 'rend1', isObj: false, included: false, visible: true, currentVisible: true, depth: 1 },
        ])
    })

    it('a missing camera fails the read and the write', () => {
        expect(getCameraVisFlags(makeCtx(null), { sceneId: 1, cameraName: 'nope' }).ok).toBe(false)
        expect(
            setCameraVisFlags(makeCtx(null), { sceneId: 1, cameraName: 'nope', entries: [] }).ok,
        ).toBe(false)
    })
})

describe('cameraVisFlags.setCameraVisFlags', () => {
    it('rebuilds the set: clear then append only included rows with isObj', () => {
        const { cam, clearVisSettings, visAppend } = makeCam('{}')
        const res = setCameraVisFlags(makeCtx(cam), {
            sceneId: 1,
            cameraName: 'cam1',
            entries: [
                { tgtId: 11, tgtName: '1CRN', isObj: true, included: true, visible: true },
                { tgtId: 21, tgtName: 'rend1', isObj: false, included: false, visible: false },
            ],
        })
        expect(res.ok).toBe(true)
        expect(clearVisSettings).toHaveBeenCalledTimes(1)
        expect(visAppend).toHaveBeenCalledTimes(1)
        expect(visAppend).toHaveBeenCalledWith(11, true, true)
    })

    // The action log replays the op by name, so the op and the text of its
    // `entries` are a wire format: included rows only, by path (uids change
    // on a replay), and nothing at all when a row names no node.
    it('records set_camera_visibility as "on|off <path>" per included row, or not at all for an unknown node', () => {
        const row = (tgtId: number, included: boolean, visible: boolean) =>
            ({ tgtId, tgtName: '', isObj: false, included, visible })
        const { cam } = makeCam('{}')
        vi.mocked(recordOp).mockClear()
        setCameraVisFlags(makeCtx(cam), {
            sceneId: 1, cameraName: 'cam1',
            entries: [row(11, true, true), row(21, true, false), row(31, false, true)],
        })
        expect(vi.mocked(recordOp).mock.calls.map((c) => [c[2], c[3]])).toEqual([
            ['set_camera_visibility', { name: 'cam1', entries: 'on node11; off node21' }],
        ])

        setCameraVisFlags(makeCtx(cam), {
            sceneId: 1, cameraName: 'cam1', entries: [row(11, true, true), row(99, true, true)],
        })
        expect(recordOp).toHaveBeenCalledTimes(1)
    })
})

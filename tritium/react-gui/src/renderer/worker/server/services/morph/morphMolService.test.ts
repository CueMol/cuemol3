/**
 * Pin contracts for `morphMol.service` (UXP `morphanim-tool.js` port):
 *   - convertToMorphMol: `toXML2(mol, 'MorphMol')` -> `fromXML` ->
 *     `appendThisFrame()` -> destroyObject(old) -> addObject(new), all inside
 *     one 'Conv Mol to MorphMol' undo txn, rolled back on failure.
 *   - getMorphFrames: parses getFrameInfoJSON; flags the "<this>" frame;
 *     reports isMorphMol=false for a non-MorphMol object.
 *   - addMorphFrameFromFile: pdb reader create/attach/read/detach then
 *     `insertBefore(frameMol, insertIndex)` inside 'Add PDB to MorphMol';
 *     the frame molecule is never added to the scene.
 *   - addMorphFrameFromMol: `toXML`/`fromXML` deep copy -> insertBefore
 *     inside 'Add mol to MorphMol'.
 *   - removeMorphFrame: refuses the "<this>" frame and out-of-range indices
 *     without opening a txn; otherwise removeFrame inside
 *     'Delete MorphMol item'.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// Spied on, not replaced: the fake scene's transactions reach the real action log.
vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@renderer/worker/server/actions/serviceOps')>()
    return { ...actual, recordOp: vi.fn(actual.recordOp) }
})

import { services } from '@renderer/worker/server/services/morph/morph.service'
import { recordOp } from '@renderer/worker/server/actions/serviceOps'
import { errorOf, fakeObject, fakeScene, makeWorkerCtx } from '@renderer/worker/testing'

const {
    convertToMorphMol,
    getMorphFrames,
    addMorphFrameFromFile,
    addMorphFrameFromMol,
    removeMorphFrame,
} = services

const FRAMES_JSON =
    '[{"name": "(this)","src": "","srctype": "<this>"},' +
    '{"name": "state2.pdb","src": "/tmp/state2.pdb","srctype": "pdb"}]'

/** Scene 100 with MorphMol 55 (the frames of FRAMES_JSON) and molecule 7. */
function setup(strMgr: Record<string, unknown> = {}) {
    const morph = fakeObject({
        uid: 55, className: 'MorphMol',
        extra: { getFrameInfoJSON: () => FRAMES_JSON, insertBefore: vi.fn(), removeFrame: vi.fn() },
    })
    const mol = fakeObject({ uid: 7 })
    const scene = fakeScene({ uid: 100, objects: [morph, mol] })
    const { ctx } = makeWorkerCtx({ scenes: [scene], extra: { strMgr } })
    return { ctx, scene, morph, mol }
}

/** What the service recorded for the action log: [sceneId, op, args, node-ref args]. */
function recordedOps() {
    return vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))
}

beforeEach(() => vi.clearAllMocks())

describe('convertToMorphMol', () => {
    function makeConvertCtx(className = 'MolCoord') {
        const srcMol = fakeObject({ uid: 5, name: '1crn', className })
        const scene = fakeScene({ uid: 100, objects: [srcMol] })
        const morph = fakeObject({ uid: 55, className: 'MorphMol', extra: { appendThisFrame: vi.fn() } })
        const xml = { __xml: true }
        const strMgr = { toXML2: vi.fn(() => xml), fromXML: vi.fn((): unknown => morph) }
        const { ctx } = makeWorkerCtx({ scenes: [scene], extra: { strMgr } })
        return { ctx, scene, srcMol, morph, xml, strMgr }
    }

    it('serializes as MorphMol, appends the this-frame, and swaps the objects in one txn', () => {
        const { ctx, scene, srcMol, morph, xml, strMgr } = makeConvertCtx()

        const res = convertToMorphMol(ctx, { sceneId: 100, objId: 5 })

        expect(strMgr.toXML2).toHaveBeenCalledWith(srcMol, 'MorphMol')
        expect(strMgr.fromXML).toHaveBeenCalledWith(xml, 100)
        expect(morph.appendThisFrame).toHaveBeenCalled()
        expect(morph.name).toBe('1crn')
        expect(scene.destroyObject).toHaveBeenCalledWith(5)
        expect(scene.addObject).toHaveBeenCalledWith(morph)
        expect(scene.undo.committed).toEqual(['Conv Mol to MorphMol'])
        expect(res).toEqual({ ok: true, morphObjId: 55, morphObjName: '1crn' })
        // The action log names the molecule that was converted, not the new object.
        expect(recordedOps()).toEqual([[100, 'convert_to_morph', { objId: 5 }, ['objId']]])
    })

    it('rolls back when the XML round trip fails', () => {
        const { ctx, scene, strMgr } = makeConvertCtx()
        strMgr.fromXML.mockReturnValue(null)

        const res = convertToMorphMol(ctx, { sceneId: 100, objId: 5 })

        expect(res.ok).toBe(false)
        expect(scene.undo.rolledBack).toEqual(['Conv Mol to MorphMol'])
        expect(scene.destroyObject).not.toHaveBeenCalled()
    })

    it('refuses an object that is already a MorphMol, and a Trajectory', () => {
        const morph = makeConvertCtx('MorphMol')
        expect(convertToMorphMol(morph.ctx, { sceneId: 100, objId: 5 }).ok).toBe(false)
        expect(morph.scene.startUndoTxn).not.toHaveBeenCalled()

        // A Trajectory is refused too: morphing it has no clear meaning.
        const traj = makeConvertCtx('Trajectory')
        expect(convertToMorphMol(traj.ctx, { sceneId: 100, objId: 5 })).toMatchObject({ ok: false, code: 'unsupported' })
        expect(traj.scene.startUndoTxn).not.toHaveBeenCalled()
    })
})

describe('getMorphFrames', () => {
    it('parses frames and flags the "<this>" entry', () => {
        const { ctx } = setup()

        const res = getMorphFrames(ctx, { sceneId: 100, objId: 55 })

        expect(res).toEqual({
            ok: true,
            isMorphMol: true,
            frames: [
                { name: '(this)', src: '', isThis: true },
                { name: 'state2.pdb', src: '/tmp/state2.pdb', isThis: false },
            ],
        })
    })

    it('reports isMorphMol=false for a plain MolCoord', () => {
        const { ctx } = setup()

        const res = getMorphFrames(ctx, { sceneId: 100, objId: 7 })

        expect(res).toEqual({ ok: true, isMorphMol: false, frames: [] })
    })
})

describe('addMorphFrameFromFile', () => {
    function makeAddCtx() {
        const frameMol = fakeObject()
        const reader = {
            compress: '',
            setPath: vi.fn(),
            attach: vi.fn(),
            read: vi.fn(),
            detach: vi.fn(),
            createDefaultObj: vi.fn(() => frameMol),
        }
        const strMgr = { createHandler: vi.fn(() => reader) }
        return { ...setup(strMgr), reader, frameMol, strMgr }
    }

    it('reads the PDB and inserts it as a frame inside "Add PDB to MorphMol"', () => {
        const { ctx, scene, morph, reader, frameMol, strMgr } = makeAddCtx()

        const res = addMorphFrameFromFile(ctx, {
            sceneId: 100, objId: 55, path: '/tmp/state2.pdb', insertIndex: -1,
        })

        expect(strMgr.createHandler).toHaveBeenCalledWith('pdb', 0)
        expect(reader.setPath).toHaveBeenCalledWith('/tmp/state2.pdb')
        expect(reader.compress).toBe('')
        expect(reader.attach).toHaveBeenCalledWith(frameMol)
        expect(reader.read).toHaveBeenCalled()
        expect(reader.detach).toHaveBeenCalled()
        expect(frameMol.name).toBe('state2.pdb')
        expect(morph.insertBefore).toHaveBeenCalledWith(frameMol, -1)
        // Frame molecules stay detached from the scene (UXP parity).
        expect(scene.addObject).not.toHaveBeenCalled()
        expect(scene.undo.committed).toEqual(['Add PDB to MorphMol'])
        expect(res).toEqual({ ok: true })
    })

    // The action log replays the insert from this record: the frame it goes
    // before is counted from 1, and null stands for an append.
    it('records add_morph_frame with the file and the 1-based frame it goes before', () => {
        const { ctx } = makeAddCtx()
        addMorphFrameFromFile(ctx, { sceneId: 100, objId: 55, path: '/tmp/a.pdb', insertIndex: 0 })
        addMorphFrameFromFile(ctx, { sceneId: 100, objId: 55, path: '/tmp/b.pdb', insertIndex: -1 })
        expect(recordedOps()).toEqual([
            [100, 'add_morph_frame', { objId: 55, file: '/tmp/a.pdb', fromObjId: null, before: 1 }, ['objId']],
            [100, 'add_morph_frame', { objId: 55, file: '/tmp/b.pdb', fromObjId: null, before: null }, ['objId']],
        ])
    })

    it('sets gzip compression for a .pdb.gz path', () => {
        const { ctx, reader } = makeAddCtx()
        addMorphFrameFromFile(ctx, {
            sceneId: 100, objId: 55, path: '/tmp/state2.pdb.gz', insertIndex: 0,
        })
        expect(reader.compress).toBe('gzip')
    })

    it('rolls back and reports the error when the read throws', () => {
        const { ctx, scene, reader } = makeAddCtx()
        reader.read = vi.fn(() => { throw new Error('bad file') })

        const res = addMorphFrameFromFile(ctx, {
            sceneId: 100, objId: 55, path: '/tmp/broken.pdb', insertIndex: -1,
        })

        expect(res.ok).toBe(false)
        expect(errorOf(res)).toContain('bad file')
        expect(scene.undo).toMatchObject({ committed: [], rolledBack: ['Add PDB to MorphMol'] })
    })
})

describe('addMorphFrameFromMol', () => {
    it('deep-copies the source mol and inserts it inside "Add mol to MorphMol"', () => {
        const copy = { __copy: true }
        const xml = { __xml: true }
        const strMgr = {
            toXML: vi.fn(() => xml),
            fromXML: vi.fn(() => copy),
        }
        const { ctx, scene, morph, mol } = setup(strMgr)

        const res = addMorphFrameFromMol(ctx, {
            sceneId: 100, objId: 55, srcObjId: 7, insertIndex: 2,
        })

        expect(strMgr.toXML).toHaveBeenCalledWith(mol)
        expect(strMgr.fromXML).toHaveBeenCalledWith(xml, 100)
        expect(morph.insertBefore).toHaveBeenCalledWith(copy, 2)
        expect(scene.undo.committed).toEqual(['Add mol to MorphMol'])
        expect(res).toEqual({ ok: true })
        // Recorded with the source molecule as a second node ref; index 2 is
        // past the two frames, so it is an append (before: null).
        expect(recordedOps()).toEqual([
            [100, 'add_morph_frame', { objId: 55, file: null, fromObjId: 7, before: null }, ['objId', 'fromObjId']],
        ])
    })
})

describe('removeMorphFrame', () => {
    it('removes a regular frame inside "Delete MorphMol item"', () => {
        const { ctx, scene, morph } = setup()

        const res = removeMorphFrame(ctx, { sceneId: 100, objId: 55, frameIndex: 1 })

        expect(morph.removeFrame).toHaveBeenCalledWith(1)
        expect(scene.undo.committed).toEqual(['Delete MorphMol item'])
        expect(res).toEqual({ ok: true })
        // The op counts frames from 1.
        expect(recordedOps()).toEqual([[100, 'remove_morph_frame', { objId: 55, frame: 2 }, ['objId']]])
    })

    it('refuses the "(this)" frame without opening a txn', () => {
        const { ctx, scene, morph } = setup()

        const res = removeMorphFrame(ctx, { sceneId: 100, objId: 55, frameIndex: 0 })

        expect(res.ok).toBe(false)
        expect(morph.removeFrame).not.toHaveBeenCalled()
        expect(scene.startUndoTxn).not.toHaveBeenCalled()
    })

    it('refuses an out-of-range index without opening a txn', () => {
        const { ctx, scene, morph } = setup()

        const res = removeMorphFrame(ctx, { sceneId: 100, objId: 55, frameIndex: 9 })

        expect(res.ok).toBe(false)
        expect(morph.removeFrame).not.toHaveBeenCalled()
        expect(scene.startUndoTxn).not.toHaveBeenCalled()
    })
})

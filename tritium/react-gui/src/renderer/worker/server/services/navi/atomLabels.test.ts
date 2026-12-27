/**
 * @file worker/server/services/navi/atomLabels.test.ts
 * @description What `setAtomLabels` writes to the action log: the
 * `set_atom_labels` op with the arguments it was given. A replay of the log
 * reads this record, so its shape is a wire contract of the service.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@renderer/worker/server/services/helpers/makeSel', () => ({
    makeSel: vi.fn(() => ({ __sel: true })),
}));
vi.mock('@renderer/worker/server/actions/serviceOps', () => ({ recordOp: vi.fn() }));

import { setAtomLabels } from '@renderer/worker/server/services/navi/atomLabels';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { fakeObject, fakeScene, makeWorkerCtx } from '@renderer/worker/testing';

/** A scene with one molecule whose selection always matches atoms 1 and 2. */
function makeFixture() {
    const scene = fakeScene({ uid: 100 });
    const mol = fakeObject({
        uid: 10,
        rendererDefaults: { extra: { maxlabel: 0, setLabel: vi.fn(() => true), removeLabel: vi.fn(() => true) } },
    });
    scene.addObject(mol);
    const { ctx } = makeWorkerCtx({
        scenes: [scene],
        createObj: () => {
            const ids = [1, 2];
            let i = 0;
            return {
                setTarget: vi.fn(),
                sel: null,
                first: () => { i = 0; },
                next: () => { i += 1; },
                hasMore: () => i < ids.length,
                getID: () => ids[i],
            };
        },
    });
    return { ctx, mol };
}

describe('setAtomLabels action-log record', () => {
    it('records set_atom_labels with the format (null for a removal), and nothing when there is no renderer to remove from', () => {
        const { ctx, mol } = makeFixture();
        const args = { sceneId: 100, objId: 10, selection: 'chain A', rendererName: 'lab' };

        // Removing before any label renderer exists gives up without a record.
        expect(setAtomLabels(ctx, { ...args, format: null })).toEqual({ ok: true, rendId: null, created: false });
        expect(recordOp).not.toHaveBeenCalled();

        const added = setAtomLabels(ctx, { ...args, format: '{resn}{resi}' });
        expect(added).toEqual({ ok: true, rendId: mol.renderers[0].uid, created: true });
        setAtomLabels(ctx, { ...args, format: null });

        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [100, 'set_atom_labels', { objId: 10, selection: 'chain A', format: '{resn}{resi}', rendererName: 'lab' }, ['objId']],
            [100, 'set_atom_labels', { objId: 10, selection: 'chain A', format: null, rendererName: 'lab' }, ['objId']],
        ]);
    });
});

/**
 * @file worker/server/services/navi/bondEditService.test.ts
 * @description Pins the observable contract of the bond-editor worker services:
 * the two-pick add gesture (first pick remembered; second pick creates a bond),
 * the same-molecule and self-bond guards (neither enforced by C++, so the worker
 * must reject them), the undo-wrapped makeBond, batched removeBond, and the
 * nonstd-bond list parsing.
 *
 * withUndoTxn runs for real, so the transaction label / commit / rollback are
 * exercised against the fake scene.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { services } from '@renderer/worker/server/services/navi/navi.service';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { fakeObject, fakePickView, fakeScene, makeWorkerCtx, pickHit } from '@renderer/worker/testing';

vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    recordOp: vi.fn(),
}));

const makeHit = (objId: number, atomId: number) => pickHit({ obj_id: objId, atom_id: atomId });

function makeHarness({ bondsJSON = '[]' }: { bondsJSON?: string } = {}) {
    const log: string[] = [];
    const mgr = {
        makeBond: vi.fn((..._args: unknown[]) => { log.push('makeBond'); }),
        removeBond: vi.fn(),
        getNostdBondsJSON: () => bondsJSON,
    };
    const mol = fakeObject({ uid: 10 });
    const view = fakePickView({ uid: vid });
    const scene = fakeScene({ uid: 1, objects: [mol], views: [view], log });
    const { ctx } = makeWorkerCtx({
        scenes: [scene],
        getService: (name) => (name === 'MolAnlManager' ? mgr : { writeln: vi.fn() }),
    });
    return { ctx, log, mgr, mol, scene, drawObj: view.drawObj, setHits: view.setHits };
}

// Unique view id per test so the module-level pick buffer never collides.
let vid = 200;
beforeEach(() => {
    vid += 1;
});

function pick(ctx: WorkerContext, viewId: number) {
    return services.bondEditPick(ctx, { viewId, x: 0, y: 0 });
}

describe('bondEditPick - add bond', () => {
    it('remembers the first pick and creates a bond on the second (one undo txn)', async () => {
        const h = makeHarness();
        h.setHits([makeHit(10, 1), makeHit(10, 2)]);

        const r1 = await pick(h.ctx, vid);
        expect(r1).toMatchObject({ handled: true, picked: 1 });
        expect(r1.done).toBeFalsy();
        expect(h.drawObj.append).toHaveBeenCalledWith(10, 1);
        expect(h.mgr.makeBond).not.toHaveBeenCalled();

        const r2 = await pick(h.ctx, vid);
        expect(r2).toMatchObject({ handled: true, done: true, picked: 0 });

        // makeBond(mol, aid1, aid2) inside the txn; renderer reads the first mol.
        expect(h.scene.getObject).toHaveBeenCalledWith(10);
        expect(h.mgr.makeBond).toHaveBeenCalledWith(h.mol, 1, 2);
        expect(h.log).toEqual(['scene.startUndoTxn(Add bond)', 'makeBond', 'scene.commitUndoTxn']);

        // crosshair cleared after completion.
        expect(h.drawObj.setEnabled).toHaveBeenLastCalledWith(false);
    });

    it('rejects a second pick in a different molecule, keeping the first pick', async () => {
        const h = makeHarness();
        h.setHits([makeHit(10, 1), makeHit(11, 2)]);
        await pick(h.ctx, vid);
        const r = await pick(h.ctx, vid);
        expect(r).toMatchObject({ handled: true, picked: 1 });
        expect(r.done).toBeFalsy();
        expect(r.statusMessage).toMatch(/same molecule/i);
        expect(h.mgr.makeBond).not.toHaveBeenCalled();
        expect(h.scene.undo.started).toEqual([]);
    });

    it('rejects bonding an atom to itself, keeping the first pick', async () => {
        const h = makeHarness();
        h.setHits([makeHit(10, 5), makeHit(10, 5)]);
        await pick(h.ctx, vid);
        const r = await pick(h.ctx, vid);
        expect(r).toMatchObject({ handled: true, picked: 1 });
        expect(r.statusMessage).toMatch(/itself/i);
        expect(h.mgr.makeBond).not.toHaveBeenCalled();
    });

    it('rolls back and reports failure when makeBond throws', async () => {
        const h = makeHarness();
        h.mgr.makeBond.mockImplementation(() => {
            throw new Error('removeBond: failed');
        });
        h.setHits([makeHit(10, 1), makeHit(10, 2)]);
        await pick(h.ctx, vid);
        const r = await pick(h.ctx, vid);
        expect(r).toMatchObject({ handled: true, done: true, picked: 0 });
        expect(r.statusMessage).toMatch(/failed/i);
        // Mislabeled C++ message must not leak through.
        expect(r.statusMessage).not.toMatch(/removeBond/);
        expect(h.scene.undo.rolledBack).toEqual(['Add bond']);
        expect(h.scene.undo.committed).toEqual([]);
    });

    it('ignores a click that does not hit a molecule (first pick kept)', async () => {
        const h = makeHarness();
        h.setHits([makeHit(10, 1), null]);
        await pick(h.ctx, vid);
        const r = await pick(h.ctx, vid);
        expect(r).toMatchObject({ handled: false, picked: 1 });
        expect(h.mgr.makeBond).not.toHaveBeenCalled();
    });
});

describe('bondEditReset', () => {
    it('clears an in-progress first pick and reports it', async () => {
        const h = makeHarness();
        h.setHits([makeHit(10, 1)]);
        await pick(h.ctx, vid);

        const r = services.bondEditReset(h.ctx, { viewId: vid });
        expect(r).toEqual({ ok: true, cleared: true });
        expect(h.drawObj.setEnabled).toHaveBeenLastCalledWith(false);

        const r2 = services.bondEditReset(h.ctx, { viewId: vid });
        expect(r2).toEqual({ ok: true, cleared: false });
    });
});

describe('bondEditRemoveBond', () => {
    it('removes every pair inside a single undo transaction', async () => {
        const h = makeHarness();
        const r = services.bondEditRemoveBond(h.ctx, {
            sceneId: 1,
            molId: 10,
            pairs: [[1, 2], [3, 4]],
        });
        expect(r).toEqual({ ok: true, removed: 2 });
        expect(h.log).toEqual(['scene.startUndoTxn(Remove bond(s))', 'scene.commitUndoTxn']);
        expect(h.mgr.removeBond).toHaveBeenNthCalledWith(1, h.mol, 1, 2);
        expect(h.mgr.removeBond).toHaveBeenNthCalledWith(2, h.mol, 3, 4);
    });

    it('is a no-op (no txn) for an empty pair list', async () => {
        const h = makeHarness();
        const r = services.bondEditRemoveBond(h.ctx, { sceneId: 1, molId: 10, pairs: [] });
        expect(r).toEqual({ ok: true, removed: 0 });
        expect(h.scene.undo.started).toEqual([]);
    });
});

describe('bond edit action-log records', () => {
    it('records add_bond / remove_bond per pair with the atoms by name, and nothing when one cannot be named', async () => {
        const h = makeHarness();
        // Atom n is A.n.CA; atom 9 has no name that leads back to it.
        const atomOf = (id: number) => ({ id, chainName: 'A', residIndex: id, name: 'CA' });
        Object.assign(h.mol, {
            getAtomByID: (id: number) => atomOf(id),
            getAtom: (_chain: string, resid: string) => (resid === '9' ? null : atomOf(Number(resid))),
        });
        const spec = (n: number) => ({ chain: 'A', resid: String(n), atomName: 'CA' });
        vi.mocked(recordOp).mockClear();

        h.setHits([makeHit(10, 1), makeHit(10, 2)]);
        await pick(h.ctx, vid);
        await pick(h.ctx, vid);
        services.bondEditRemoveBond(h.ctx, { sceneId: 1, molId: 10, pairs: [[1, 2], [3, 4]] });

        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(2))).toEqual([
            ['add_bond', { objId: 10, atoms: [spec(1), spec(2)] }, ['objId']],
            ['remove_bond', { objId: 10, atoms: [spec(1), spec(2)] }, ['objId']],
            ['remove_bond', { objId: 10, atoms: [spec(3), spec(4)] }, ['objId']],
        ]);

        // One unnameable atom drops the whole record, the nameable pair included.
        vi.mocked(recordOp).mockClear();
        const r = services.bondEditRemoveBond(h.ctx, { sceneId: 1, molId: 10, pairs: [[1, 2], [3, 9]] });
        expect(r).toEqual({ ok: true, removed: 2 });
        expect(recordOp).not.toHaveBeenCalled();
    });
});

describe('bondEditListBonds', () => {
    it('parses getNostdBondsJSON into atom pairs', async () => {
        const bondsJSON = JSON.stringify([
            [
                { aid: 1, chain: 'A', resid: '5', resn: 'GLY', aname: 'CA' },
                { aid: 2, chain: 'A', resid: '6', resn: 'ALA', aname: 'N' },
            ],
        ]);
        const h = makeHarness({ bondsJSON });
        const r = services.bondEditListBonds(h.ctx, { sceneId: 1, molId: 10 });
        expect(r.bonds).toHaveLength(1);
        expect(r.bonds[0][0]).toMatchObject({ aid: 1, aname: 'CA', resid: '5' });
        expect(r.bonds[0][1]).toMatchObject({ aid: 2, aname: 'N' });
    });

    it('returns an empty list on malformed JSON', async () => {
        const h = makeHarness({ bondsJSON: 'not json' });
        expect(services.bondEditListBonds(h.ctx, { sceneId: 1, molId: 10 }).bonds).toEqual([]);
    });
});

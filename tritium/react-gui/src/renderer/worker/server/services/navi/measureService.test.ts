/**
 * @file worker/server/services/navi/measureService.test.ts
 * @description Pins the observable contract of the measure (distance / angle /
 * torsion) worker services: the pick state machine, the create-or-reuse +
 * undo-wrapped label creation, the degenerate guard, the crosshair feedback
 * lifecycle, reset, and the target listing.
 *
 * withUndoTxn runs for real, so the transaction label / commit / rollback are
 * exercised against the fake scene.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { services } from '@renderer/worker/server/services/navi/navi.service';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import {
    fakeObject, fakePickView, fakeRenderer, fakeScene, makeWorkerCtx, pickHit, type FakeRenderer,
} from '@renderer/worker/testing';

type MeasureMode = 'distance' | 'angle' | 'torsion';

const makeHit = (objId: number, atomId: number) => pickHit({ obj_id: objId, atom_id: atomId });

function makeHarness({ renderers = [] }: { renderers?: FakeRenderer[] } = {}) {
    const log: string[] = [];
    const labels = {
        appendById: vi.fn(() => { log.push('rend.appendById'); }),
        appendAngleById: vi.fn(),
        appendTorsionById: vi.fn(),
    };
    for (const r of renderers) Object.assign(r, labels);
    const mol = fakeObject({ uid: 10, renderers, rendererDefaults: { extra: labels }, log });
    const findRend = vi.spyOn(mol, 'getRendererByNameType');
    const view = fakePickView({ uid: vid });
    const scene = fakeScene({ objects: [mol], views: [view], log });
    const { ctx } = makeWorkerCtx({ scenes: [scene], getService: () => ({ writeln: vi.fn() }) });
    return { ctx, log, labels, mol, findRend, scene, view, drawObj: view.drawObj, setHits: view.setHits };
}

// Unique view id per test so the module-level pick buffer never collides.
let vid = 100;
beforeEach(() => {
    vid += 1;
});

function pick(ctx: WorkerContext, viewId: number, mode: MeasureMode, target = '') {
    return services.measurePick(ctx, { viewId, x: 0, y: 0, mode, target });
}

describe('measurePick - distance', () => {
    it('creates a named atomintr renderer and appends in undo txn after 2 picks', async () => {
        const h = makeHarness();
        h.setHits([makeHit(10, 1), makeHit(10, 2)]);

        const r1 = await pick(h.ctx, vid, 'distance');
        expect(r1).toMatchObject({ handled: true, picked: 1 });
        expect(r1.done).toBeFalsy();
        // Each pick shows a crosshair through the view's draw object.
        expect(h.view.getDrawObj).toHaveBeenCalledWith('DistPickDrawObj');
        expect(h.drawObj.setEnabled).toHaveBeenCalledWith(true);
        expect(h.drawObj.append).toHaveBeenCalledWith(10, 1);

        const r2 = await pick(h.ctx, vid, 'distance');
        expect(r2).toMatchObject({ handled: true, done: true, picked: 0 });

        // create -> name -> applyStyles -> appendById, all inside the txn.
        // An empty target means the renderer named "measure".
        expect(h.findRend).toHaveBeenCalledWith('measure', 'atomintr');
        expect(h.labels.appendById).toHaveBeenCalledWith(1, 10, 2, true);
        expect(h.log).toEqual([
            'scene.startUndoTxn(Define Distance Label)',
            'mol.createRenderer(atomintr)',
            'rend.name=measure',
            'rend.applyStyles(DefaultLabel,DefaultAtomIntr)',
            'rend.appendById',
            'scene.commitUndoTxn',
        ]);

        // crosshair cleared after completion.
        expect(h.drawObj.setEnabled).toHaveBeenLastCalledWith(false);
    });

    it('reuses an existing named renderer without create/applyStyles', async () => {
        const rend = fakeRenderer({ type: 'atomintr', name: 'sites' });
        const h = makeHarness({ renderers: [rend] });
        h.setHits([makeHit(10, 1), makeHit(10, 2)]);

        await pick(h.ctx, vid, 'distance', 'sites');
        await pick(h.ctx, vid, 'distance', 'sites');

        expect(h.findRend).toHaveBeenCalledWith('sites', 'atomintr');
        expect(h.mol.createRenderer).not.toHaveBeenCalled();
        expect(rend.applyStyles).not.toHaveBeenCalled();
        expect(h.labels.appendById).toHaveBeenCalledWith(1, 10, 2, true);
    });

    it('cancels a same-atom pick without starting a transaction', async () => {
        const h = makeHarness();
        h.setHits([makeHit(10, 5), makeHit(10, 5)]);
        await pick(h.ctx, vid, 'distance');
        const r = await pick(h.ctx, vid, 'distance');
        expect(r.done).toBe(true);
        expect(r.statusMessage).toMatch(/cancel/i);
        expect(h.scene.undo.started).toEqual([]);
        expect(h.labels.appendById).not.toHaveBeenCalled();
    });
});

describe('measurePick - angle / torsion', () => {
    it('angle: appendAngleById with the second pick as the vertex', async () => {
        const h = makeHarness();
        h.setHits([makeHit(10, 1), makeHit(11, 2), makeHit(12, 3)]);
        await pick(h.ctx, vid, 'angle');
        await pick(h.ctx, vid, 'angle');
        const r = await pick(h.ctx, vid, 'angle');
        expect(r.done).toBe(true);
        expect(h.labels.appendAngleById).toHaveBeenCalledWith(1, 11, 2, 12, 3);
        expect(h.scene.undo.committed).toEqual(['Define Angle Label']);
        // renderer created on the first pick's molecule.
        expect(h.scene.getObject).toHaveBeenCalledWith(10);
    });

    it('torsion: appendTorsionById with all four atoms in order', async () => {
        const h = makeHarness();
        h.setHits([makeHit(10, 1), makeHit(11, 2), makeHit(12, 3), makeHit(13, 4)]);
        await pick(h.ctx, vid, 'torsion');
        await pick(h.ctx, vid, 'torsion');
        await pick(h.ctx, vid, 'torsion');
        const r = await pick(h.ctx, vid, 'torsion');
        expect(r.done).toBe(true);
        expect(h.labels.appendTorsionById).toHaveBeenCalledWith(1, 11, 2, 12, 3, 13, 4);
        expect(h.scene.undo.committed).toEqual(['Define Torsion Label']);
    });
});

describe('measurePick - feedback / non-hits', () => {
    it('ignores a click that does not hit a molecule', async () => {
        const h = makeHarness();
        h.setHits([null]);
        const r = await pick(h.ctx, vid, 'distance');
        expect(r).toMatchObject({ handled: false, picked: 0 });
        expect(h.drawObj.append).not.toHaveBeenCalled();
    });
});

describe('measureReset', () => {
    it('clears an in-progress sequence and reports it', async () => {
        const h = makeHarness();
        h.setHits([makeHit(10, 1)]);
        await pick(h.ctx, vid, 'distance');

        const r = services.measureReset(h.ctx, { viewId: vid });
        expect(r).toEqual({ ok: true, cleared: true });
        expect(h.drawObj.setEnabled).toHaveBeenLastCalledWith(false);

        const r2 = services.measureReset(h.ctx, { viewId: vid });
        expect(r2).toEqual({ ok: true, cleared: false });
    });

    it('drops a pick whose hit test was still running when the sequence was canceled', async () => {
        const h = makeHarness();
        h.setHits([makeHit(10, 1)]);
        const pending = pick(h.ctx, vid, 'distance');
        services.measureReset(h.ctx, { viewId: vid });

        expect(await pending).toEqual({ handled: false, picked: 0 });
        expect(h.drawObj.append).not.toHaveBeenCalled();
    });
});

describe('measureListTargets', () => {
    it('returns unique sorted atomintr renderer names, recursing into groups', async () => {
        const h = makeHarness({
            renderers: [
                fakeRenderer({ type: 'simple', name: 'cartoon' }),
                fakeRenderer({ type: 'atomintr', name: 'sites' }),
                fakeRenderer({ type: '*group', name: 'grp' }),
                fakeRenderer({ type: 'atomintr', name: 'measure', group: 'grp' }),
            ],
        });
        const r = services.measureListTargets(h.ctx, { viewId: vid });
        expect(r.names).toEqual(['measure', 'sites']);
    });

    it('returns an empty list on malformed scene JSON', async () => {
        const h = makeHarness();
        h.scene.getSceneDataJSON.mockReturnValue('not json');
        expect(services.measureListTargets(h.ctx, { viewId: vid }).names).toEqual([]);
    });
});

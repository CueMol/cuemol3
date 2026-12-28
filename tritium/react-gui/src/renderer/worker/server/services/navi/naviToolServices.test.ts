import { describe, it, expect, vi } from 'vitest';
import { services } from '@renderer/worker/server/services/navi/navi.service';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { fakeObject, fakePickView, fakeScene, makeWorkerCtx, pickHit } from '@renderer/worker/testing';

vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    recordOp: vi.fn(),
}));

const { naviHitTest, naviClickAtom, naviResidSel, naviCtxSelect, naviCtxUnselect } = services;

/** A selection that keeps the expression it was compiled from. */
function fakeSel(compiles: boolean) {
    const sel = { text: '', compile: (str: string) => { sel.text = str; return compiles; } };
    return sel;
}

/** Every hit test of view 1 answers `hitStr`; the hit atom is A.10.CA of molecule 1, and atom 41 is in A.7. */
function makeCtx(hitStr: string | null = null, compiles = true) {
    const atom = { id: 42, chainName: 'A', residIndex: '10', name: 'CA' };
    const atomOfResid7 = { ...atom, id: 41, residIndex: '7' };
    const rrs = {
        fromSel: vi.fn(),
        contains: vi.fn(() => false),
        append: vi.fn(),
        remove: vi.fn(),
        toSel: vi.fn(() => ({ toString: () => "'A'.10.*" })),
    };
    const mol = fakeObject({
        uid: 1,
        extra: { getAtomByID: (id: number) => (id === 41 ? atomOfResid7 : atom), getAtom: () => atom, getResidue: () => ({}) },
        rendererDefaults: { extra: { addLabel: vi.fn(() => true), removeLabel: vi.fn() } },
    });
    const view = fakePickView({ uid: 1, extra: { hitTestResult: () => hitStr } });
    const scene = fakeScene({ uid: 99, objects: [mol], views: [view] });
    const msgLog = { writeln: vi.fn() };
    const { ctx } = makeWorkerCtx({
        scenes: [scene],
        getService: () => msgLog,
        createObj: (cls) => (cls === 'ResidRangeSet' ? rrs : fakeSel(compiles)),
    });
    return { ctx, scene, mol, msgLog, rrs };
}

describe('naviHitTest', () => {
    it('returns { hit: false } when hitTest returns null', async () => {
        const { ctx } = makeCtx(null);
        expect(await naviHitTest(ctx, { viewId: 1, x: 0, y: 0 })).toEqual({ hit: false });
    });

    it('returns { hit: true, raw } when hitTest returns valid JSON', async () => {
        const { ctx } = makeCtx(pickHit());
        const result = await naviHitTest(ctx, { viewId: 1, x: 10, y: 20 });
        expect(result.hit).toBe(true);
        expect(result.raw).toBeDefined();
        expect(result.raw!.obj_name).toBe('mol1');
        expect(result.raw!.message).toBe('ALA 10 CA');
    });
});

describe('naviClickAtom', () => {
    it('returns { handled: false } when no hit', async () => {
        const { ctx } = makeCtx(null);
        const r = await naviClickAtom(ctx, { viewId: 1, x: 0, y: 0 });
        expect(r.handled).toBe(false);
    });

    it('handles LWObject (non-MolCoord) with statusMessage', async () => {
        const hit = pickHit({ objtype: 'LWObject' });
        const { ctx, msgLog } = makeCtx(hit);
        const r = await naviClickAtom(ctx, { viewId: 1, x: 0, y: 0 });
        expect(r.handled).toBe(true);
        expect(r.statusMessage).toContain('LWObject');
        expect(msgLog.writeln).toHaveBeenCalledWith(expect.stringContaining('LWObject'));
    });

    it('handles MolCoord with statusMessage including occ/bfac/pos', async () => {
        const { ctx, msgLog, scene } = makeCtx(pickHit());
        const r = await naviClickAtom(ctx, { viewId: 1, x: 0, y: 0 });
        expect(r.handled).toBe(true);
        expect(r.statusMessage).toContain('Molecule [mol1]');
        expect(r.statusMessage).toContain('O: 1.00');
        expect(r.statusMessage).toContain('B: 25.50');
        expect(r.statusMessage).toContain('Pos:');
        // The same line goes to the message log, and the label toggle is one undo step.
        expect(msgLog.writeln).toHaveBeenCalledWith(r.statusMessage);
        expect(scene.undo.committed).toEqual(['Add atom label']);
    });

    it('includes symop in statusMessage for symm renderer', async () => {
        const hit = pickHit({ rendtype: '*symm', symm_name: '2_555' });
        const { ctx } = makeCtx(hit);
        const r = await naviClickAtom(ctx, { viewId: 1, x: 0, y: 0 });
        expect(r.statusMessage).toContain('symop: 2_555');
    });
});

describe('naviResidSel', () => {
    it('returns { handled: false } when no hit', async () => {
        const { ctx } = makeCtx(null);
        const r = await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'toggle' });
        expect(r.handled).toBe(false);
    });

    it('returns { handled: false } for non-MolCoord hit', async () => {
        const { ctx } = makeCtx(pickHit({ objtype: 'LWObject' }));
        const r = await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'toggle' });
        expect(r.handled).toBe(false);
    });

    it('returns { handled: true, objId, atomId, selStr } on toggle for MolCoord', async () => {
        const { ctx, scene } = makeCtx(pickHit());
        const r = await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'toggle' });
        expect(r.handled).toBe(true);
        expect(r.objId).toBe(1);
        expect(r.atomId).toBe(42);
        // The whole mol.sel after the toggle, for the selection history.
        expect(r.selStr).toBe("'A'.10.*");
        expect(scene.undo.committed).toEqual(['Toggle select atom(s)']);
    });

    it('takes an already selected residue out of the selection, in an undo txn', async () => {
        const { ctx, scene, rrs } = makeCtx(pickHit());
        rrs.contains.mockReturnValue(true);
        const r = await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'toggle' });
        expect(r.handled).toBe(true);
        expect(rrs.remove).toHaveBeenCalledTimes(1);
        expect(rrs.append).not.toHaveBeenCalled();
        expect(scene.undo.committed).toEqual(['Toggle select atom(s)']);
    });

    it('extend adds the residues from the previous pick to this one', async () => {
        const { ctx, mol, rrs } = makeCtx(pickHit());
        await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'extend', prevObjId: 1, prevAtomId: 41 });
        expect(rrs.append).toHaveBeenCalledExactlyOnceWith(mol, expect.objectContaining({ text: "'A'.7:10.*" }));
    });
});

describe('naviTool action-log records', () => {
    it('records the label state a click leaves and the whole selection a residue click leaves', async () => {
        const { ctx } = makeCtx(pickHit());
        vi.mocked(recordOp).mockClear();

        await naviClickAtom(ctx, { viewId: 1, x: 0, y: 0 });
        await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'toggle' });
        // An extend that gives up (the previous pick is on another object) records nothing,
        // but the click still counts as handled.
        const extend = await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'extend', prevObjId: 999, prevAtomId: 10 });
        expect(extend.handled).toBe(true);

        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            // The atom by name and the state it ends in (addLabel succeeded: on), not a toggle.
            [99, 'set_atom_label', { objId: 1, atoms: [{ chain: 'A', resid: '10', atomName: 'CA' }], on: true }, ['objId']],
            // The selection after the toggle, as text.
            [99, 'set_mol_selection', { objId: 1, selection: "'A'.10.*" }, ['objId']],
        ]);
    });
});

describe('naviCtxtMenu action-log records', () => {
    it('reports a selection that does not compile, and leaves no undo step', () => {
        const { ctx, scene } = makeCtx(null, false);
        expect(naviCtxSelect(ctx, { viewId: 1, objId: 1, atomId: 42, mode: 'residue' }))
            .toMatchObject({ ok: false, code: 'invalid-args' });
        expect(scene.undo.committed).toEqual([]);
    });

    it('records set_mol_selection with the expression applied, and an empty one for unselect', async () => {
        const { ctx } = makeCtx(pickHit());
        vi.mocked(recordOp).mockClear();

        // The expression applied is also what the call returns.
        expect(naviCtxSelect(ctx, { viewId: 1, objId: 1, atomId: 42, mode: 'residue' }))
            .toEqual({ ok: true, selStr: "'A'.10.*" });
        naviCtxUnselect(ctx, { viewId: 1, objId: 1 });

        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [99, 'set_mol_selection', { objId: 1, selection: "'A'.10.*" }, ['objId']],
            [99, 'set_mol_selection', { objId: 1, selection: '' }, ['objId']],
        ]);
    });

    it('selects, returns and records the same expression for an atom, a chain and the whole molecule', () => {
        const expected = { atom: 'aid 42', chain: "c;'A'", mol: '*' } as const;
        for (const mode of ['atom', 'chain', 'mol'] as const) {
            const { ctx, mol } = makeCtx();
            vi.mocked(recordOp).mockClear();
            const selStr = expected[mode];
            expect(naviCtxSelect(ctx, { viewId: 1, objId: 1, atomId: 42, mode })).toEqual({ ok: true, selStr });
            expect(mol.sel).toMatchObject({ text: selStr });
            expect(vi.mocked(recordOp).mock.calls.map((c) => c[3])).toEqual([{ objId: 1, selection: selStr }]);
        }
    });
});

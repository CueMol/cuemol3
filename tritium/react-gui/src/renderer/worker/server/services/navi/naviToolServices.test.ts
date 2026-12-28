import { describe, it, expect, vi } from 'vitest';
import { services } from '@renderer/worker/server/services/navi/navi.service';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';

vi.mock('@renderer/worker/server/actions/serviceOps', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    recordOp: vi.fn(),
}));

const { naviHitTest, naviClickAtom, naviResidSel, naviCtxSelect, naviCtxUnselect } = services;

function makeHitResult(overrides: Record<string, any> = {}) {
    return JSON.stringify({
        objtype: 'MolCoord',
        obj_id: 1,
        obj_name: 'mol1',
        rend_id: 10,
        rend_name: 'ribbon1',
        rendtype: '*ribbon',
        atom_id: 42,
        sel: 'aid 42',
        message: 'ALA 10 CA',
        x: 1.0, y: 2.0, z: 3.0,
        occ: 1.0, bfac: 25.5,
        ...overrides,
    });
}

function makeCtx(hitStr: string | null = null): WorkerContext {
    const mockView = {
        hitTestRequest: () => 1,
        hitTestResult: vi.fn(() => hitStr),
        getScene: vi.fn(() => mockScene),
    };
    const mockAtom = {
        id: 42,
        chainName: 'A',
        residIndex: '10',
        name: 'CA',
    };
    const mockResidue = {};
    const mockRrs = {
        fromSel: vi.fn(),
        contains: vi.fn(() => false),
        append: vi.fn(),
        remove: vi.fn(),
        toSel: vi.fn(() => ({ toString: () => "'A'.10.*" })),
    };
    const mockSel = { compile: vi.fn(() => true) };
    const mockRenderer = {
        addLabel: vi.fn(() => true),
        removeLabel: vi.fn(),
        applyStyles: vi.fn(),
    };
    const mockMol = {
        uid: 1,
        getAtomByID: vi.fn(() => mockAtom),
        getAtom: vi.fn(() => mockAtom),
        getResidue: vi.fn(() => mockResidue),
        getRendererByNameType: vi.fn(() => null),
        getRendererByType: vi.fn(() => null),
        createRenderer: vi.fn(() => mockRenderer),
        sel: { toString: () => '' },
    };
    const mockScene = {
        getObject: vi.fn(() => mockMol),
        uid: 99,
        startUndoTxn: vi.fn(),
        commitUndoTxn: vi.fn(),
        rollbackUndoTxn: vi.fn(),
    };
    const mockMsgLog = { writeln: vi.fn() };
    const ctx = {
        sceMgr: {
            getView: vi.fn(() => mockView),
            getScene: vi.fn(() => mockScene),
        },
        svc: {
            readbacksSettled: async () => undefined,
            getService: vi.fn(() => mockMsgLog),
            createObj: vi.fn((cls: string) => {
                if (cls === 'ResidRangeSet') return mockRrs;
                if (cls === 'SelCommand') return mockSel;
                return null;
            }),
        },
    } as unknown as WorkerContext;

    return ctx;
}

describe('naviHitTest', () => {
    it('returns { hit: false } when hitTest returns null', async () => {
        const ctx = makeCtx(null);
        expect(await naviHitTest(ctx, { viewId: 1, x: 0, y: 0 })).toEqual({ hit: false });
    });

    it('returns { hit: false } when hitTest returns empty string', async () => {
        const ctx = makeCtx('');
        expect(await naviHitTest(ctx, { viewId: 1, x: 0, y: 0 })).toEqual({ hit: false });
    });

    it('returns { hit: true, raw } when hitTest returns valid JSON', async () => {
        const ctx = makeCtx(makeHitResult());
        const result = await naviHitTest(ctx, { viewId: 1, x: 10, y: 20 });
        expect(result.hit).toBe(true);
        expect(result.raw).toBeDefined();
        expect(result.raw!.obj_name).toBe('mol1');
        expect(result.raw!.message).toBe('ALA 10 CA');
    });
});

describe('naviClickAtom', () => {
    it('returns { handled: false } when no hit', async () => {
        const ctx = makeCtx(null);
        const r = await naviClickAtom(ctx, { viewId: 1, x: 0, y: 0 });
        expect(r.handled).toBe(false);
    });

    it('handles LWObject (non-MolCoord) with statusMessage', async () => {
        const hit = makeHitResult({ objtype: 'LWObject' });
        const ctx = makeCtx(hit);
        const r = await naviClickAtom(ctx, { viewId: 1, x: 0, y: 0 });
        expect(r.handled).toBe(true);
        expect(r.statusMessage).toContain('LWObject');
        const msgLog = ctx.svc.getService('MsgLog') as any;
        expect(msgLog.writeln).toHaveBeenCalledWith(expect.stringContaining('LWObject'));
    });

    it('handles MolCoord with statusMessage including occ/bfac/pos', async () => {
        const ctx = makeCtx(makeHitResult());
        const r = await naviClickAtom(ctx, { viewId: 1, x: 0, y: 0 });
        expect(r.handled).toBe(true);
        expect(r.statusMessage).toContain('Molecule [mol1]');
        expect(r.statusMessage).toContain('O: 1.00');
        expect(r.statusMessage).toContain('B: 25.50');
        expect(r.statusMessage).toContain('Pos:');
    });

    it('includes symop in statusMessage for symm renderer', async () => {
        const hit = makeHitResult({ rendtype: '*symm', symm_name: '2_555' });
        const ctx = makeCtx(hit);
        const r = await naviClickAtom(ctx, { viewId: 1, x: 0, y: 0 });
        expect(r.statusMessage).toContain('symop: 2_555');
    });

    it('calls MsgLog.writeln with the status message', async () => {
        const ctx = makeCtx(makeHitResult());
        await naviClickAtom(ctx, { viewId: 1, x: 0, y: 0 });
        const msgLog = ctx.svc.getService('MsgLog') as any;
        expect(msgLog.writeln).toHaveBeenCalledWith(expect.any(String));
    });

    it('calls withUndoTxn for atom label toggle', async () => {
        const ctx = makeCtx(makeHitResult());
        await naviClickAtom(ctx, { viewId: 1, x: 0, y: 0 });
        const view = (ctx.sceMgr as any).getView(1);
        const scene = view.getScene();
        expect(scene.startUndoTxn).toHaveBeenCalledWith('Add atom label');
    });
});

describe('naviResidSel', () => {
    it('returns { handled: false } when no hit', async () => {
        const ctx = makeCtx(null);
        const r = await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'toggle' });
        expect(r.handled).toBe(false);
    });

    it('returns { handled: false } for non-MolCoord hit', async () => {
        const ctx = makeCtx(makeHitResult({ objtype: 'LWObject' }));
        const r = await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'toggle' });
        expect(r.handled).toBe(false);
    });

    it('returns { handled: true, objId, atomId, selStr } on toggle for MolCoord', async () => {
        const ctx = makeCtx(makeHitResult());
        const r = await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'toggle' });
        expect(r.handled).toBe(true);
        expect(r.objId).toBe(1);
        expect(r.atomId).toBe(42);
        // The whole mol.sel after the toggle, for the selection history.
        expect(r.selStr).toBe("'A'.10.*");
    });

    it('calls withUndoTxn with correct label', async () => {
        const ctx = makeCtx(makeHitResult());
        await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'toggle' });
        const view = (ctx.sceMgr as any).getView(1);
        const scene = view.getScene();
        expect(scene.startUndoTxn).toHaveBeenCalledWith('Toggle select atom(s)');
    });

    it('takes an already selected residue out of the selection, in an undo txn', async () => {
        const ctx = makeCtx(makeHitResult());
        const rrs = (ctx.svc as any).createObj('ResidRangeSet');
        rrs.contains.mockReturnValue(true);
        const r = await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'toggle' });
        expect(r.handled).toBe(true);
        expect(rrs.remove).toHaveBeenCalledTimes(1);
        expect(rrs.append).not.toHaveBeenCalled();
        const scene = (ctx.sceMgr as any).getView(1).getScene();
        expect(scene.startUndoTxn).toHaveBeenCalledWith('Toggle select atom(s)');
    });

    it('skip extend when prevObjId does not match', async () => {
        const ctx = makeCtx(makeHitResult({ obj_id: 1 }));
        const r = await naviResidSel(ctx, {
            viewId: 1, x: 0, y: 0,
            mode: 'extend',
            prevObjId: 999,
            prevAtomId: 10,
        });
        // extend should bail out because prevObjId !== obj_id
        // withUndoTxn is still called but the inner code returns early
        expect(r.handled).toBe(true); // handled returns true even if extend no-ops
    });
});

describe('naviTool action-log records', () => {
    it('records the label state a click leaves and the whole selection a residue click leaves', async () => {
        const ctx = makeCtx(makeHitResult());
        vi.mocked(recordOp).mockClear();

        await naviClickAtom(ctx, { viewId: 1, x: 0, y: 0 });
        await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'toggle' });
        // An extend that gives up (the previous pick is on another object) records nothing.
        await naviResidSel(ctx, { viewId: 1, x: 0, y: 0, mode: 'extend', prevObjId: 999, prevAtomId: 10 });

        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            // The atom by name and the state it ends in (addLabel succeeded: on), not a toggle.
            [99, 'set_atom_label', { objId: 1, atoms: [{ chain: 'A', resid: '10', atomName: 'CA' }], on: true }, ['objId']],
            // The selection after the toggle, as text.
            [99, 'set_mol_selection', { objId: 1, selection: "'A'.10.*" }, ['objId']],
        ]);
    });
});

describe('naviCtxtMenu action-log records', () => {
    it('records set_mol_selection with the expression applied, and an empty one for unselect', async () => {
        const ctx = makeCtx(makeHitResult());
        vi.mocked(recordOp).mockClear();

        naviCtxSelect(ctx, { viewId: 1, objId: 1, atomId: 42, mode: 'residue' });
        naviCtxUnselect(ctx, { viewId: 1, objId: 1 });

        expect(vi.mocked(recordOp).mock.calls.map((c) => c.slice(1))).toEqual([
            [99, 'set_mol_selection', { objId: 1, selection: "'A'.10.*" }, ['objId']],
            [99, 'set_mol_selection', { objId: 1, selection: '' }, ['objId']],
        ]);
    });
});

describe('naviCtxSelect', () => {
    it('applies the residue expression and returns it as selStr', async () => {
        const ctx = makeCtx(makeHitResult());
        const r = naviCtxSelect(ctx, { viewId: 1, objId: 1, atomId: 42, mode: 'residue' });
        expect(r).toEqual({ ok: true, selStr: "'A'.10.*" });
    });
});

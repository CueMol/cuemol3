// Runs in Web Worker thread. Wrappers are sync (no await on C++ wrappers).
import { fail, type Result } from '@renderer/worker/shared/result';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord';
import type { MolAtom } from '@cuemol/core/src/wrappers/MolAtom';
import type { SymmRenderer } from '@cuemol/core/src/wrappers/SymmRenderer';
import type { Vector } from '@cuemol/core/src/wrappers/Vector';
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel';
import { aroundSel, invertSel, simplifySel, toggleSidechainSel } from '@renderer/worker/server/services/helpers/simplifySel';
import { getViewSceneOrNull, getViewSceneObjOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { undoTxnResult } from '../withUndoTxn';
import { quoteSelName } from '@renderer/worker/server/services/helpers/selName';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { withViewAnim } from '@renderer/worker/server/services/view/viewAnim';

/**
 * Granularity of an atom context-menu selection. Canonical source for the
 * `mode` field carried by the `naviCtxSelect` / `naviCtxAddSelect` services
 * (used to be inline-duplicated across the renderer-side facade).
 */
export type SelectMode = 'atom' | 'residue' | 'chain' | 'mol';

/**
 * Result of a context-menu service that writes `mol.sel`. `selStr` is the
 * expression the service built and applied, returned so the renderer can
 * record it in the selection history (the worker has no localStorage).
 */
export type NaviCtxSelResult = Result<{
    selStr?: string;
}>;

// ---- internal helpers ----

function autoCreateSelRend(mol: MolCoord): void {
    const selRend = mol.getRendererByType('*selection');
    if (!selRend) {
        mol.createRenderer('*selection');
    }
}

function applyMolSel(ctx: WorkerContext, mol: MolCoord, selStr: string, sceneUid: number): Result {
    autoCreateSelRend(mol);
    const sel = makeSel(ctx, selStr, sceneUid);
    if (sel === null) return fail(`invalid selection "${selStr}"`, 'invalid-args');
    // Same change as `set_mol_selection` (applyMolSelString), which also
    // creates the `*selection` renderer when the molecule has none.
    recordOp(ctx, sceneUid, 'set_mol_selection', { objId: mol.uid, selection: selStr }, ['objId']);
    mol.sel = sel;
    return { ok: true };
}

function buildSelStr(mol: MolCoord, atomId: number, mode: SelectMode): string | null {
    const atom = mol.getAtomByID(atomId) as MolAtom;
    if (!atom) return null;
    const chainName: string = atom.chainName;
    const residIndex: string = atom.residIndex;

    // A chain name reaches the selection grammar as a literal, so it has to be
    // quoted: mmCIF auth_asym_id may contain a space, which would otherwise
    // parse as a different expression. quoteSelName returns null for a name the
    // grammar cannot represent at all.
    const chain = quoteSelName(chainName);
    if (!chain) return null;

    switch (mode) {
        case 'atom':     return `aid ${atomId}`;
        case 'residue':  return `${chain}.${residIndex}.*`;
        case 'chain':    return `c;${chain}`;
        case 'mol':      return '*';
    }
}

// ---- services ----

export interface NaviCenterAtArgs {
    viewId: number; x: number; y: number; z: number;
    /** Move the view as an animated transition (GUI callers). */
    animate?: boolean;
}

export function naviCenterAt(ctx: WorkerContext, args: NaviCenterAtArgs): Result {
    const vs = getViewSceneOrNull(ctx, args.viewId);
    if (!vs) return fail('view not found', 'not-found');
    const pos = ctx.svc.createObj('Vector') as Vector;
    pos.set3(args.x, args.y, args.z);
    withViewAnim(ctx, vs.view, args.animate, () => vs.view.setViewCenter(pos));
    return { ok: true };
}

export interface NaviCenterAtSymmArgs {
    viewId: number; objId: number; rendId: number; atomId: number; symmId: number;
    /** Move the view as an animated transition (GUI callers). */
    animate?: boolean;
}

export function naviCenterAtSymm(ctx: WorkerContext, args: NaviCenterAtSymmArgs): Result {
    const vsm = getViewSceneObjOrNull<MolCoord>(ctx, args.viewId, args.objId);
    if (!vsm) return fail('molecule or view not found', 'not-found');
    const rend = vsm.scene.getRenderer(args.rendId) as SymmRenderer;
    if (!rend) return fail('renderer not found', 'not-found');
    const atom = vsm.obj.getAtomByID(args.atomId) as MolAtom;
    if (!atom) return fail('atom not found', 'not-found');
    const pos = atom.pos as Vector;
    const matrix = rend.getXformMatrix(args.symmId);
    pos.w = 1.0;
    const transformedPos = matrix.mulvec(pos);
    withViewAnim(ctx, vsm.view, args.animate, () => vsm.view.setViewCenter(transformedPos));
    return { ok: true };
}

export interface NaviCtxSelectArgs { viewId: number; objId: number; atomId: number; mode: SelectMode; }

export function naviCtxSelect(ctx: WorkerContext, args: NaviCtxSelectArgs): NaviCtxSelResult {
    const vsm = getViewSceneObjOrNull<MolCoord>(ctx, args.viewId, args.objId);
    if (!vsm) return fail('molecule or view not found', 'not-found');
    const selStr = buildSelStr(vsm.obj, args.atomId, args.mode);
    if (!selStr) return fail('atom not found', 'not-found');
    return undoTxnResult(vsm.scene, 'Select atom(s)', () => {
        const res = applyMolSel(ctx, vsm.obj, selStr, vsm.scene.uid);
        return res.ok ? { ok: true, selStr } : res;
    });
}

export function naviCtxAddSelect(ctx: WorkerContext, args: NaviCtxSelectArgs): NaviCtxSelResult {
    const vsm = getViewSceneObjOrNull<MolCoord>(ctx, args.viewId, args.objId);
    if (!vsm) return fail('molecule or view not found', 'not-found');
    const newSelStr = buildSelStr(vsm.obj, args.atomId, args.mode);
    if (!newSelStr) return fail('atom not found', 'not-found');
    const prevSelStr = vsm.obj.sel.toString();
    const selStr = prevSelStr
        ? simplifySel(ctx, `(${prevSelStr}) or (${newSelStr})`, vsm.scene.uid)
        : newSelStr;
    return undoTxnResult(vsm.scene, 'Add select atom(s)', () => {
        const res = applyMolSel(ctx, vsm.obj, selStr, vsm.scene.uid);
        return res.ok ? { ok: true, selStr } : res;
    });
}

export interface NaviCtxObjArgs { viewId: number; objId: number; }

export function naviCtxUnselect(ctx: WorkerContext, args: NaviCtxObjArgs): Result {
    const vsm = getViewSceneObjOrNull<MolCoord>(ctx, args.viewId, args.objId);
    if (!vsm) return fail('molecule or view not found', 'not-found');
    return undoTxnResult(vsm.scene, 'Unselect molecule', () => {
        return applyMolSel(ctx, vsm.obj, '', vsm.scene.uid);
    });
}

export function naviCtxInvertSel(ctx: WorkerContext, args: NaviCtxObjArgs): NaviCtxSelResult {
    const vsm = getViewSceneObjOrNull<MolCoord>(ctx, args.viewId, args.objId);
    if (!vsm) return fail('molecule or view not found', 'not-found');
    const selStr = invertSel(ctx, vsm.obj.sel.toString(), vsm.scene.uid);
    return undoTxnResult(vsm.scene, 'Invert mol selection', () => {
        const res = applyMolSel(ctx, vsm.obj, selStr, vsm.scene.uid);
        return res.ok ? { ok: true, selStr } : res;
    });
}

export function naviCtxToggleSidechain(ctx: WorkerContext, args: NaviCtxObjArgs): NaviCtxSelResult {
    const vsm = getViewSceneObjOrNull<MolCoord>(ctx, args.viewId, args.objId);
    if (!vsm) return fail('molecule or view not found', 'not-found');
    const prevSelStr = vsm.obj.sel.toString();
    if (!prevSelStr) return fail('the molecule has no selection', 'invalid-args');
    const selStr = toggleSidechainSel(ctx, prevSelStr, vsm.scene.uid);
    return undoTxnResult(vsm.scene, 'Toggle bysidech', () => {
        const res = applyMolSel(ctx, vsm.obj, selStr, vsm.scene.uid);
        return res.ok ? { ok: true, selStr } : res;
    });
}

export interface NaviCtxAroundArgs { viewId: number; objId: number; distance: number; byres: boolean; }

export function naviCtxAround(ctx: WorkerContext, args: NaviCtxAroundArgs): NaviCtxSelResult {
    const vsm = getViewSceneObjOrNull<MolCoord>(ctx, args.viewId, args.objId);
    if (!vsm) return fail('molecule or view not found', 'not-found');
    const prevSelStr = vsm.obj.sel.toString();
    if (!prevSelStr) return fail('the molecule has no selection', 'invalid-args');
    const selStr = aroundSel(ctx, prevSelStr, vsm.scene.uid, args.distance, args.byres);
    return undoTxnResult(vsm.scene, 'Around mol selection', () => {
        const res = applyMolSel(ctx, vsm.obj, selStr, vsm.scene.uid);
        return res.ok ? { ok: true, selStr } : res;
    });
}

/**
 * @file plugins/sequence/worker/seqPanelOps.ts
 * @description Worker services for the bottom Sequence panel
 * (`panel.btmpanel-holder.seq`). Backs single-residue toggle, range
 * select by residue range, and view-centering on a specific residue.
 *
 * Mirrors UXP `bottom-panels/seqpanel.js` `toggleResidSel` / `rangeSelect`
 * / `centerAt`. The ResidRangeSet pattern matches `naviTool.service.ts`
 * `naviResidSel` (hit-test counterpart); here the chain + residue index
 * arrive directly from the UI, no hit test required.
 */

import { fail, failFrom, type Result } from '@renderer/worker/shared/result';
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord';
import type { MolResidue } from '@cuemol/core/src/wrappers/MolResidue';
import type { ResidRangeSet } from '@cuemol/core/src/wrappers/ResidRangeSet';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { getSceneOrNull, getViewSceneObjOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel';
import { withUndoTxn } from '@renderer/worker/server/services/withUndoTxn';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { withViewAnim } from '@renderer/worker/server/services/view/viewAnim';

// --- toggleResidueSelection ---

export interface ToggleResidueSelectionArgs {
    sceneId: number;
    molId: number;
    chainName: string;
    /** ResidIndex string (e.g. "10" or "10A"). */
    residueIndex: string;
}

export type ToggleResidueSelectionResult = Result<{
    /** The whole `mol.sel` after the toggle (for the selection history). */
    selStr: string;
}>;

function autoCreateSelRend(mol: MolCoord): void {
    if (!mol.getRendererByType('*selection')) {
        mol.createRenderer('*selection');
    }
}

export function toggleResidueSelection(
    ctx: WorkerContext,
    args: ToggleResidueSelectionArgs,
): ToggleResidueSelectionResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const mol = scene.getObject(args.molId) as MolCoord | null;
    if (!mol) return fail('molecule not found', 'not-found');

    const residue = mol.getResidue(args.chainName, args.residueIndex) as MolResidue | null;
    if (!residue) return fail('residue not found', 'not-found');

    let selStr: string | undefined;
    withUndoTxn(scene, 'Toggle select atom(s)', () => {
        autoCreateSelRend(mol);
        const rrs = ctx.svc.createObj('ResidRangeSet') as ResidRangeSet;
        rrs.fromSel(mol, mol.sel);

        const addSel = makeSel(ctx, `'${args.chainName}'.${args.residueIndex}.*`, scene.uid);
        if (addSel === null) return;

        if (rrs.contains(residue)) {
            rrs.remove(mol, addSel);
        } else {
            rrs.append(mol, addSel);
        }
        const sel = rrs.toSel(mol);
        mol.sel = sel;
        selStr = String(sel.toString());
        // The selection it ends with, so running it again does not depend on the one before.
        recordOp(ctx, scene.uid, 'set_mol_selection', { objId: args.molId, selection: selStr }, ['objId']);
    });
    return selStr !== undefined ? { ok: true, selStr } : fail('the selection could not be made', 'native');
}

// --- rangeSelectResidues ---

export interface RangeSelectResiduesArgs {
    sceneId: number;
    molId: number;
    chainName: string;
    /** ResidIndex string of the range start (marker / mPrevRes). */
    fromIndex: string;
    /** ResidIndex string of the range end (mouseup / click target). */
    toIndex: string;
    /**
     * When true, if the `from` residue is already selected, the range is
     * removed (toggle-off); when false, the range is unconditionally
     * appended. Mirrors UXP `panel.rangeSelect(res, bToggle)`.
     */
    toggle: boolean;
}

export type RangeSelectResiduesResult = Result<{
    /** The whole `mol.sel` after the range edit (for the selection history). */
    selStr: string;
}>;

export function rangeSelectResidues(
    ctx: WorkerContext,
    args: RangeSelectResiduesArgs,
): RangeSelectResiduesResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const mol = scene.getObject(args.molId) as MolCoord | null;
    if (!mol) return fail('molecule not found', 'not-found');

    const fromResidue = mol.getResidue(args.chainName, args.fromIndex) as MolResidue | null;
    if (!fromResidue) return fail('residue not found', 'not-found');

    let selStr: string | undefined;
    withUndoTxn(scene, 'Toggle select atom(s)', () => {
        autoCreateSelRend(mol);
        const rrs = ctx.svc.createObj('ResidRangeSet') as ResidRangeSet;
        rrs.fromSel(mol, mol.sel);

        const addSel = makeSel(
            ctx,
            `'${args.chainName}'.${args.toIndex}:${args.fromIndex}.*`,
            scene.uid,
        );
        if (addSel === null) return;

        if (args.toggle && rrs.contains(fromResidue)) {
            rrs.remove(mol, addSel);
        } else {
            rrs.append(mol, addSel);
        }
        const sel = rrs.toSel(mol);
        mol.sel = sel;
        selStr = String(sel.toString());
        // The selection it ends with, so running it again does not depend on the one before.
        recordOp(ctx, scene.uid, 'set_mol_selection', { objId: args.molId, selection: selStr }, ['objId']);
    });
    return selStr !== undefined ? { ok: true, selStr } : fail('the selection could not be made', 'native');
}

// --- centerOnResidue ---

export interface CenterOnResidueArgs {
    viewId: number;
    sceneId: number;
    molId: number;
    chainName: string;
    residueIndex: string;
    /** Move the view as an animated transition (GUI callers). */
    animate?: boolean;
}

export type CenterOnResidueResult = Result;

export function centerOnResidue(
    ctx: WorkerContext,
    args: CenterOnResidueArgs,
): CenterOnResidueResult {
    const vsm = getViewSceneObjOrNull<MolCoord>(ctx, args.viewId, args.molId);
    if (!vsm) return fail('molecule or view not found', 'not-found');
    if (vsm.scene.uid !== args.sceneId) return fail('the view shows another scene', 'invalid-args');

    const residue = vsm.obj.getResidue(args.chainName, args.residueIndex) as MolResidue | null;
    if (!residue) return fail('residue not found', 'not-found');

    let pos;
    try {
        pos = residue.getPivotPos();
    } catch (e) {
        return failFrom(e);
    }
    if (!pos) return fail('the residue has no position', 'native');
    withViewAnim(ctx, vsm.view, args.animate, () => vsm.view.setViewCenter(pos));
    return { ok: true };
}

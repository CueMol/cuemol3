/**
 * @file worker/server/services/superposeMol.service.ts
 * @description Worker service backing the "Molecular superposition" tool
 * dialog. Ports UXP `tools/ssm_sup.js` (`gSSMSupDlg.onDialogAccept`):
 *   - Compile the reference / moving atom-selection strings.
 *   - Call `MolAnlManager.superposeUSalign1`, `superposeSSM1` or `superposeLSQ1`
 *     under an undo txn
 *     (rolling back the whole superposition on failure).
 *   - Optionally recenter the active view onto the moving selection
 *     (`MolCoord.fitView2`), matching the UXP "Auto recenter" checkbox.
 *
 * The molecule pickers and selection-string editing live client-side in
 * `MolSuperposeDialog` (via `ObjectSelect` + `MolSelList`); this service only
 * performs the C++ mutation so it can be wrapped in a single undo step.
 *
 * The result carries the statistics C++ keeps for the superposition
 * (`getLastSuperposeJSON`: RMSD, aligned residues or atoms, rotation, and
 * the TM-scores for US-align), which the `superpose` op prints.
 *
 * The UXP "Write RMSD info file" feature (LSQ-only `calcRMSD` to a file) is
 * intentionally not ported yet -- it needs a native save dialog. See the
 * superposition ADR for the deferral.
 */

import { fail, failFrom, type Result } from '@renderer/worker/shared/result';
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord';
import type { MolSelection } from '@cuemol/core/src/wrappers/MolSelection';
import type { MolAnlManager } from '@cuemol/core/src/wrappers/MolAnlManager';
import type { View } from '@cuemol/core/src/wrappers/View';
import type { Object as CueMolObject } from '@cuemol/core/src/wrappers/Object';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { getSceneOrNull, getViewOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel';
import { withUndoTxn } from '../withUndoTxn';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import type { SuperposeAlgo, SuperposeStats, UsalignPivot } from '@renderer/worker/shared/superposeTypes';
import { refuseTrajectory } from '@renderer/worker/server/services/helpers/refuseTrajectory';
import { asMolCoord, asMolSelection } from '@renderer/worker/server/services/helpers/wrapperCast';

export type { SuperposeAlgo } from '@renderer/worker/shared/superposeTypes';

export interface SuperposeMolArgs {
    sceneId: number;
    /** Active view uid; only used when `autoRecenter` is set. */
    viewId: number;
    algo: SuperposeAlgo;
    /** Reference MolCoord uid (stays fixed). */
    refObjId: number;
    /** Reference atom-selection expression (empty / "*" selects all atoms). */
    refSel: string;
    /** Moving MolCoord uid (transformed onto the reference). */
    movObjId: number;
    /** Moving atom-selection expression. */
    movSel: string;
    /** US-align representative atom (see `USALIGN_PIVOTS`); default 'auto'. */
    pivot?: UsalignPivot;
    /** Store the transform in the `xformMat` property instead of applying it. */
    useprop: boolean;
    /** Fit the active view onto the moving selection after superposition. */
    autoRecenter: boolean;
}

export type SuperposeMolResult = Result<{
    /** What the superposition achieved; absent when C++ reported nothing readable. */
    stats?: SuperposeStats;
}>;

/** The statistics C++ kept for the superposition that just ran, if readable. */
function readStats(mgr: MolAnlManager): SuperposeStats | undefined {
    try {
        const json = mgr.getLastSuperposeJSON();
        if (!json) return undefined;
        const v = JSON.parse(json) as SuperposeStats;
        return typeof v.rmsd === 'number' && typeof v.nalgn === 'number' ? v : undefined;
    } catch {
        return undefined;
    }
}

/**
 * `fitView2` lives on MolCoord but not on every Object subclass at the C++
 * layer; probe before calling so a missing-method case is skipped cleanly
 * rather than crashing the worker (matches UXP `'fitView2' in target`).
 */
function tryFitView2(mol: MolCoord, view: View, sel: MolSelection): void {
    const fn = (mol as unknown as { fitView2?: unknown }).fitView2;
    if (typeof fn !== 'function') return;
    try {
        mol.fitView2(view, sel);
    } catch {
        // Recenter is a convenience; ignore failures so the superposition
        // result (already committed) still reports success.
    }
}

export function superposeMol(
    ctx: WorkerContext,
    args: SuperposeMolArgs,
): SuperposeMolResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');

    const refMol = scene.getObject(args.refObjId) as CueMolObject | null;
    if (!refMol) return fail('reference molecule not found', 'not-found');
    const movMol = scene.getObject(args.movObjId) as CueMolObject | null;
    if (!movMol) return fail('moving molecule not found', 'not-found');
    const traj = refuseTrajectory(refMol, 'superpose') ?? refuseTrajectory(movMol, 'superpose');
    if (traj) return traj;

    const refSel = makeSel(ctx, args.refSel, scene.uid);
    if (!refSel) return fail('invalid reference selection', 'invalid-args');
    const movSel = makeSel(ctx, args.movSel, scene.uid);
    if (!movSel) return fail('invalid moving selection', 'invalid-args');

    const mgr = ctx.svc.getService('MolAnlManager') as MolAnlManager | null;
    if (!mgr) return fail('MolAnlManager unavailable');

    const ref = asMolCoord(refMol);
    const mov = asMolCoord(movMol);
    const rsel = asMolSelection(refSel);
    const msel = asMolSelection(movSel);

    // Let the exception propagate out of withUndoTxn so the whole
    // superposition is rolled back (UXP `rollbackUndoTxn` on failure).
    try {
        withUndoTxn(scene, 'Mol superpose', () => {
            recordOp(ctx, scene.uid, 'superpose', {
                movId: args.movObjId,
                refId: args.refObjId,
                movSel: args.movSel,
                refSel: args.refSel,
                algo: args.algo,
                ...(args.algo === 'USalign' && args.pivot ? { pivot: args.pivot } : {}),
                keepAsProperty: args.useprop,
                ...(args.autoRecenter ? { recenter: true } : {}),
            }, ['movId', 'refId']);
            if (args.algo === 'USalign') {
                mgr.superposeUSalign1(ref, rsel, mov, msel, args.pivot ?? 'auto', args.useprop);
            } else if (args.algo === 'SSM') {
                mgr.superposeSSM1(ref, rsel, mov, msel, args.useprop);
            } else {
                mgr.superposeLSQ1(ref, rsel, mov, msel, args.useprop);
            }
        });
    } catch (e) {
        return failFrom(e);
    }

    // Read before anything else can run a superposition on the singleton.
    const stats = readStats(mgr);

    if (args.autoRecenter) {
        const view = getViewOrNull(ctx, args.viewId);
        if (view) tryFitView2(mov, view as unknown as View, msel);
    }

    return stats ? { ok: true, stats } : { ok: true };
}

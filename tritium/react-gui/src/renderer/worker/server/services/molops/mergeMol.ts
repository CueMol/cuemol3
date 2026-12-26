/**
 * @file worker/server/services/mergeMol.service.ts
 * @description Worker service backing the "Merge molecule" tool dialog
 * (`dialog.tool.mol-merge`). Ports UXP `tools/mol_merge.js`
 * (`gMolMrgDlg.onDialogAccept`):
 *   - Compile the source atom selection.
 *   - Copy the selected atoms from the source molecule into the destination
 *     via `MolAnlManager.copyAtoms(toMol, fromMol, sel)`.
 *   - When "Copy" is off (move), delete the selected atoms from the source via
 *     `MolAnlManager.deleteAtoms(fromMol, sel)`.
 *
 * Both steps run in a single "Merge molecule" undo txn. Unlike the single-call
 * tool services, the multi-step move must roll back as a whole: errors (or a
 * `false` return) propagate out of the txn callback so `withUndoTxn` rolls back
 * the copy too, preventing a half-merged duplicate.
 */

import { fail, failFrom, type Result } from '@renderer/worker/shared/result';
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord';
import type { MolSelection } from '@cuemol/core/src/wrappers/MolSelection';
import type { MolAnlManager } from '@cuemol/core/src/wrappers/MolAnlManager';
import type { Object as CueMolObject } from '@cuemol/core/src/wrappers/Object';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel';
import { withUndoTxn } from '../withUndoTxn';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { refuseTrajectory } from '@renderer/worker/server/services/helpers/refuseTrajectory';

export interface MergeMolArgs {
    sceneId: number;
    /** Source MolCoord object uid (atoms come from here). */
    fromObjId: number;
    /** Destination MolCoord object uid (atoms go here). */
    toObjId: number;
    /** Atom-selection expression against the source molecule. */
    selStr: string;
    /** true = copy (keep source atoms), false = move (delete from source). */
    copy: boolean;
}

export type MergeMolResult = Result;

export function mergeMol(ctx: WorkerContext, args: MergeMolArgs): MergeMolResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');

    if (args.fromObjId === args.toObjId) {
        return fail('source and destination must differ', 'invalid-args');
    }

    const fromMol = scene.getObject(args.fromObjId) as CueMolObject | null;
    if (!fromMol) return fail('source molecule not found', 'not-found');
    const toMol = scene.getObject(args.toObjId) as CueMolObject | null;
    if (!toMol) return fail('destination molecule not found', 'not-found');
    // Merging adds atoms to the destination and a move removes them from the
    // source. A copy out of a trajectory would only read its current frame,
    // but there is little point to it, so a trajectory is refused either way.
    const traj =
        refuseTrajectory(toMol, 'merging') ?? refuseTrajectory(fromMol, 'merging');
    if (traj) return traj;

    const sel = makeSel(ctx, args.selStr, scene.uid);
    if (!sel) return fail('invalid selection', 'invalid-args');

    const mgr = ctx.svc.getService('MolAnlManager') as MolAnlManager | null;
    if (!mgr) return fail('MolAnlManager unavailable');

    const from = fromMol as unknown as MolCoord;
    const to = toMol as unknown as MolCoord;
    const s = sel as unknown as MolSelection;

    try {
        withUndoTxn(scene, 'Merge molecule', () => {
            recordOp(ctx, scene.uid, 'merge_molecules', {
                fromId: args.fromObjId,
                toId: args.toObjId,
                selection: args.selStr,
                copy: args.copy,
            }, ['fromId', 'toId']);
            // copyAtoms(destination, source, selection)
            if (!mgr.copyAtoms(to, from, s)) {
                throw new Error('copyAtoms failed');
            }
            if (!args.copy) {
                if (!mgr.deleteAtoms(from, s)) {
                    throw new Error('deleteAtoms failed');
                }
            }
        });
    } catch (e) {
        return failFrom(e);
    }
    return { ok: true };
}

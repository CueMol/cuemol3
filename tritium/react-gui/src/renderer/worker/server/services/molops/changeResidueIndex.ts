/**
 * @file worker/server/services/changeResidueIndex.service.ts
 * @description Worker service backing the "Change residue index" tool dialog
 * (`dialog.tool.chg-resindex`). Ports UXP `tools/chg_resindex.js`
 * (`gChgResIndDlg.onDialogAccept`):
 *   - Compile the atom selection string against the target molecule.
 *   - Call `MolAnlManager.renumResIndex` (when renumber is on) or
 *     `shiftResIndex` (off) with the shift/start flag and value, under an
 *     undo txn.
 *
 * The molecule picker, selection, mode (shift/start), value and renumber flag
 * live client-side in `ChangeResidueIndexDialog`; this service only performs
 * the C++ mutation so it can be wrapped in a single undo step.
 */

import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { resolveMolTool } from '@renderer/worker/server/services/molops/molAnlTool';
import { undoTxnResult } from '../withUndoTxn';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { ok, fail, type Result } from '@renderer/worker/shared/result';
import { asMolCoord, asMolSelection } from '@renderer/worker/server/services/helpers/wrapperCast';

export interface ChangeResidueIndexArgs {
    sceneId: number;
    /** Target MolCoord object uid. */
    objId: number;
    /** Atom-selection expression (empty selects all residues). */
    selStr: string;
    /** true = "Shift by" (relative), false = "Start from" (absolute). */
    bshift: boolean;
    /** Shift delta (shift mode) or start number (start mode). */
    value: number;
    /** true = renumber (renumResIndex), false = shift (shiftResIndex). */
    renumber: boolean;
}

export type ChangeResidueIndexResult = Result;

export function changeResidueIndex(
    ctx: WorkerContext,
    args: ChangeResidueIndexArgs,
): ChangeResidueIndexResult {
    const t = resolveMolTool(ctx, args.sceneId, args.objId, args.selStr);
    if ('ok' in t) return t;
    const { scene, mol, sel, mgr } = t;

    // renumResIndex / shiftResIndex return a boolean success flag:
    // false -> rollback (no commit).
    return undoTxnResult(scene, 'Change residue index', () => {
        recordOp(ctx, scene.uid, 'renumber_residues', {
            objId: args.objId,
            mode: args.bshift ? 'shift' : 'start',
            value: args.value,
            selection: args.selStr.trim() === '' ? null : args.selStr,
            renumber: args.renumber,
        }, ['objId']);
        const m = asMolCoord(mol);
        const s = asMolSelection(sel);
        const done = args.renumber
            ? mgr.renumResIndex(m, s, args.bshift, args.value)
            : mgr.shiftResIndex(m, s, args.bshift, args.value);
        return done ? ok() : fail('residue index change was rejected', 'native');
    });
}

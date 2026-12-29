import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import { failFrom, type Result } from '@renderer/worker/shared/result';
import { txnBegin, txnEnd } from '@renderer/worker/server/actions/actionLog';
import { refuseGuiEdit } from '@renderer/worker/server/actions/guiEdit';

/**
 * Run `fn` inside an undo transaction, committing on success and
 * rolling back + rethrowing on a throw.
 *
 * The throw propagates to the caller, which is responsible for
 * translating it into whatever result/error shape it returns. For an
 * internal helper of such a caller; a service itself returns
 * {@link undoTxnResult}.
 *
 * Throws without running `fn` when an action holds the scene (`refuseGuiEdit`).
 *
 * @param scene - Scene owning the UndoManager.
 * @param label - Undo-stack label for this edit.
 * @param fn - Mutation thunk; its return value is passed through.
 * @returns Whatever `fn` returns.
 */
export function withUndoTxn<T>(scene: Scene, label: string, fn: () => T): T {
    const refused = refuseGuiEdit(scene);
    if (refused) throw new Error(refused.error);
    scene.startUndoTxn(label);
    txnBegin(scene, label, 'gui');
    try {
        const result = fn();
        scene.commitUndoTxn();
        txnEnd(scene, true);
        return result;
    } catch (e) {
        scene.rollbackUndoTxn();
        txnEnd(scene, false);
        throw e;
    }
}

/**
 * Run `fn` inside an undo transaction, committing only when it returns a
 * success result.
 *
 * This is the default for a service that returns {@link Result}:
 *
 *   - `fn()` returns `{ ok: true, ... }` -> `commitUndoTxn()`, result passed through.
 *   - `fn()` returns `{ ok: false }`     -> `rollbackUndoTxn()`, result passed through.
 *   - `fn()` throws                     -> `rollbackUndoTxn()` + `failFrom(e)`.
 *
 * Rolling back on a Fail return is the point. `commitUndoTxn` commits whatever
 * mutations happened before the body gave up, which would leave a half-done
 * edit on the undo stack and drop the user's Redo; rollback takes those
 * mutations back and touches neither stack. (A commit that recorded nothing
 * keeps the redo side -- src/qsys/UndoManager.cpp -- so an early bail-out
 * with no mutation is harmless either way.)
 *
 * The caller returns the result or checks it: a throw arrives there as a Fail,
 * so dropping it would report a failure as success (ESLint rejects the call as
 * a statement of its own).
 *
 * A GUI edit on a scene an action holds is refused before `fn` runs
 * (`actions/guiEdit.ts`).
 *
 * Both helpers tell the action log (`actions/actionLog.ts`) where the
 * transaction starts and ends, so the row it makes holds what ran inside.
 *
 * @param scene - Scene owning the UndoManager.
 * @param label - Undo-stack label for this edit.
 * @param fn - Mutation thunk returning the service result.
 */
export function undoTxnResult<T extends object>(
    scene: Scene,
    label: string,
    fn: () => Result<T>,
): Result<T> {
    const refused = refuseGuiEdit(scene);
    if (refused) return refused;
    scene.startUndoTxn(label);
    txnBegin(scene, label, 'gui');
    let result: Result<T>;
    try {
        result = fn();
    } catch (e) {
        scene.rollbackUndoTxn();
        txnEnd(scene, false);
        return failFrom(e);
    }
    if (result.ok) scene.commitUndoTxn();
    else scene.rollbackUndoTxn();
    txnEnd(scene, result.ok);
    return result;
}

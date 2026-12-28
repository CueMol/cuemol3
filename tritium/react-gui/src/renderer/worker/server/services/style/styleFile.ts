// Runs in Web Worker thread. Wrappers are sync (no await on C++ wrappers).
//
// style file I/O.
// Mirrors UXP `workspace_panel.js` handlers:
//   - loadStyleSetFromFile      -> onStyLoadFile  (always loads as read-only)
//   - saveStyleSetToFile        -> onStySaveFileAs (path-explicit save)
//   - saveStyleSetToCurrentSrc  -> onStySaveFile   (uses current StyleSet.src;
//                                 caller falls back to save-as when there is
//                                 no src by checking `getStyleSet().src`
//                                 from the pre-fetched styleInfo)
//
// The renderer side is responsible for invoking the native file picker
// (via DIALOG_STYLE_OPEN / DIALOG_STYLE_SAVE IPCs) and forwarding the
// resolved absolute path here. The worker does not own the dialog.

import { fail, ok, type Result } from '@renderer/worker/shared/result';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { undoTxnResult } from '../withUndoTxn';
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { isValidUid } from '@renderer/worker/shared/uid';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { styleSetNameOf } from './styleSetEdit';

interface StyleManagerLike {
    loadStyleSetFromFile(scopeId: number, path: string, readOnly: boolean): number;
    saveStyleSetToFile(scopeId: number, styleSetId: number, path: string): boolean;
    getStyleSetSource(styleSetId: number): string;
    firePendingEvents?(): void;
}

function getStyleMgr(ctx: WorkerContext): StyleManagerLike | null {
    return (ctx.svc.getService('StyleManager') as unknown as StyleManagerLike | null) ?? null;
}

// --- loadStyleSetFromFile ---

export interface LoadStyleSetFromFileArgs {
    sceneId: number;
    /** Absolute path returned by the renderer-side native file picker. */
    path: string;
}

export type LoadStyleSetFromFileResult = Result<{
    /** New StyleSet uid, or -1 on failure (matches the C++ contract). */
    newId: number;
}>;

export function loadStyleSetFromFile(
    ctx: WorkerContext,
    args: LoadStyleSetFromFileArgs,
): LoadStyleSetFromFileResult {
    if (args.path.length === 0) return fail('no file path given', 'invalid-args');
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const mgr = getStyleMgr(ctx);
    if (!mgr) return fail('the style manager is unavailable', 'unsupported');

    const res = undoTxnResult(scene, 'Load style file', () => {
        // UXP `onStyLoadFile` always passes bReadOnly=true for the
        // file-load entry point -- external styles arrive read-only by
        // default. The user can toggle off later via the ctxmenu item.
        const newId = mgr.loadStyleSetFromFile(args.sceneId, args.path, true);
        if (!isValidUid(newId)) return fail(`${args.path} could not be read as a style file`, 'io');
        recordOp(ctx, scene.uid, 'load_style_file', { path: args.path });
        return ok({ newId });
    });
    if (!res.ok) return res;
    try { mgr.firePendingEvents?.(); } catch { /* ignore */ }
    return res;
}

// --- saveStyleSetToFile (Save As) ---

export interface SaveStyleSetToFileArgs {
    sceneId: number;
    /** scope id (0 for global, scene.uid for scene-local). */
    scopeId: number;
    styleSetId: number;
    /** Absolute path returned by the renderer-side native save dialog. */
    path: string;
}

export type SaveStyleSetToFileResult = Result;

export function saveStyleSetToFile(
    ctx: WorkerContext,
    args: SaveStyleSetToFileArgs,
): SaveStyleSetToFileResult {
    if (args.path.length === 0) return fail('no file path given', 'invalid-args');
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const mgr = getStyleMgr(ctx);
    if (!mgr) return fail('the style manager is unavailable', 'unsupported');

    const name = styleSetNameOf(ctx, scene.uid, args.styleSetId);
    // UXP wraps the Save As call in a "Change style's source" undo txn
    // because `saveStyleSetToFile` updates `StyleSet.src` as a side-effect.
    return undoTxnResult(scene, "Change style's source", () => {
        if (!mgr.saveStyleSetToFile(args.scopeId, args.styleSetId, args.path)) {
            return fail(`the style set could not be written to ${args.path}`, 'io');
        }
        if (name !== null) recordOp(ctx, scene.uid, 'save_style_file', { styleSet: name, path: args.path });
        return ok();
    });
}

// --- saveStyleSetToCurrentSrc (overwrite) ---

export interface SaveStyleSetToCurrentSrcArgs {
    sceneId: number;
    scopeId: number;
    styleSetId: number;
}

export type SaveStyleSetToCurrentSrcResult = Result<{
    /**
     * True when the style had a `src` and we performed the save in place.
     * False when there was no src -- the renderer should fall back to the
     * Save As flow (matches UXP `onStySaveFile`'s "perform save-as" branch).
     */
    saved: boolean;
}>;

export function saveStyleSetToCurrentSrc(
    ctx: WorkerContext,
    args: SaveStyleSetToCurrentSrcArgs,
): SaveStyleSetToCurrentSrcResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const mgr = getStyleMgr(ctx);
    if (!mgr) return fail('the style manager is unavailable', 'unsupported');

    const src = mgr.getStyleSetSource(args.styleSetId);
    if (!src) {
        // No src -- caller should run save-as instead. Reported as ok+saved:false
        // so the renderer can distinguish "service failed" from "empty src".
        return { ok: true, saved: false };
    }

    const name = styleSetNameOf(ctx, scene.uid, args.styleSetId);
    return undoTxnResult(scene, 'Save style file', () => {
        if (!mgr.saveStyleSetToFile(args.scopeId, args.styleSetId, src)) {
            return fail(`the style set could not be written to ${src}`, 'io');
        }
        if (name !== null) recordOp(ctx, scene.uid, 'save_style_file', { styleSet: name, path: null });
        return ok({ saved: true });
    });
}

// Runs in Web Worker thread. Wrappers are sync (no await on C++ wrappers).
//
// style ctxmenu CRUD + read-only toggle. Mirrors the UXP
// handlers in `workspace_panel.js`:
//   - createStyleSet      -> `createStyle` (NB UXP uses a window.prompt
//                            here; the renderer handles the name input
//                            via TextPromptDialog before dispatch)
//   - destroyStyleSet     -> `destroyStyle`
//   - toggleStyleSetReadOnly -> `onStyToggleRo`
//
// Style nodes have no name setter and global styles (`scopeId === 0`) are
// not editable, matching UXP `onStyToggleRo` early-return.

import { fail, type Result } from '@renderer/worker/shared/result';
import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { withUndoTxn } from '../withUndoTxn';
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { INVALID_UID, isValidUid } from '@renderer/worker/shared/uid';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { styleSetNameOf } from './styleSetEdit';

interface StyleManagerLike {
    createStyleSet(name: string, scopeId: number): number;
    destroyStyleSet(scopeId: number, styleSetId: number): boolean;
    hasStyleSet(name: string, scopeId: number): number;
    getStyleSet(styleSetId: number): StyleSetLike | null;
    firePendingEvents?(): void;
}

interface StyleSetLike {
    name: string;
    src: string;
    readonly: boolean;
    modified: boolean;
}

function getStyleMgr(ctx: WorkerContext): StyleManagerLike | null {
    const mgr = ctx.svc.getService('StyleManager') as unknown as StyleManagerLike | null;
    return mgr ?? null;
}

// --- createStyleSet ---

export interface CreateStyleSetArgs {
    sceneId: number;
    /** User-confirmed name. Worker rejects empty / already-taken names. */
    name: string;
}

export type CreateStyleSetResult = Result<{
    /** New StyleSet uid, or -1 on failure. */
    newId: number;
}>;

export function createStyleSet(
    ctx: WorkerContext,
    args: CreateStyleSetArgs,
): CreateStyleSetResult {
    const trimmed = args.name.trim();
    if (trimmed.length === 0) return fail('the name is empty', 'invalid-args');
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const mgr = getStyleMgr(ctx);
    if (!mgr) return fail('the style manager is unavailable', 'unsupported');
    if (mgr.hasStyleSet(trimmed, args.sceneId) !== 0) return fail(`a style set named "${trimmed}" already exists`, 'invalid-args');

    let newId = INVALID_UID;
    withUndoTxn(scene, 'Create style', () => {
        recordOp(ctx, scene.uid, 'create_style_set', { name: trimmed });
        newId = mgr.createStyleSet(trimmed, args.sceneId);
    });
    if (!isValidUid(newId)) return fail('the style set could not be created', 'native');
    return { ok: true, newId };
}

// --- destroyStyleSet ---

export interface DestroyStyleSetArgs {
    sceneId: number;
    /** scope id of the style set (0 for global, scene.uid for scene-local). */
    scopeId: number;
    styleSetId: number;
}

export type DestroyStyleSetResult = Result;

export function destroyStyleSet(
    ctx: WorkerContext,
    args: DestroyStyleSetArgs,
): DestroyStyleSetResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const mgr = getStyleMgr(ctx);
    if (!mgr) return fail('the style manager is unavailable', 'unsupported');

    return destroyStyleSetIn(ctx, scene, mgr, args.scopeId, args.styleSetId);
}

/** Destroy a style set in one undo txn, recorded as `delete_style_set` by its name. */
export function destroyStyleSetIn(
    ctx: WorkerContext,
    scene: Scene,
    mgr: { destroyStyleSet(scopeId: number, styleSetId: number): boolean },
    scopeId: number,
    styleSetId: number,
): DestroyStyleSetResult {
    const name = styleSetNameOf(ctx, scene.uid, styleSetId);
    let ok = false;
    withUndoTxn(scene, 'Destroy style', () => {
        if (name !== null) recordOp(ctx, scene.uid, 'delete_style_set', { styleSet: name });
        ok = mgr.destroyStyleSet(scopeId, styleSetId);
    });
    return ok ? { ok: true } : fail('the style set could not be deleted', 'native');
}

// --- toggleStyleSetReadOnly ---
//
// UXP `onStyToggleRo`: global styles (`scope==0`) are not toggleable, and
// modified scene-local styles cannot move read-only -> read-write fails
// silently (the menu item is disabled in that case via pre-fetch).
// Returns the new readonly state on success.

export interface ToggleStyleSetReadOnlyArgs {
    sceneId: number;
    scopeId: number;
    styleSetId: number;
}

export type ToggleStyleSetReadOnlyResult = Result<{
    /** Resulting readonly state when ok===true. */
    readonly: boolean;
}>;

export function toggleStyleSetReadOnly(
    ctx: WorkerContext,
    args: ToggleStyleSetReadOnlyArgs,
): ToggleStyleSetReadOnlyResult {
    if (args.scopeId === 0) return fail('a global style set cannot be changed', 'unsupported');
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const mgr = getStyleMgr(ctx);
    if (!mgr) return fail('the style manager is unavailable', 'unsupported');
    const set = mgr.getStyleSet(args.styleSetId);
    if (!set) return fail('style set not found', 'not-found');

    let next: boolean;
    if (set.readonly) {
        next = false;
    } else {
        // RW -> RO refused when modified (UXP's alert is dropped; the
        // menu item is already disabled by the pre-fetch gate).
        if (set.modified) return fail('a changed style set cannot be made read only', 'unsupported');
        next = true;
    }

    const name = styleSetNameOf(ctx, scene.uid, args.styleSetId);
    let assigned = false;
    withUndoTxn(scene, 'Toggle style read-only', () => {
        if (name !== null) recordOp(ctx, scene.uid, 'set_style_readonly', { styleSet: name, readonly: next });
        set.readonly = next;
        assigned = true;
    });
    if (!assigned) return fail('the style set could not be changed', 'native');
    return { ok: true, readonly: next };
}

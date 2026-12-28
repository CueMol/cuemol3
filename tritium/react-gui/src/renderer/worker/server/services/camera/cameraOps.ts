// Runs in Web Worker thread. Wrappers are sync (no await on C++ wrappers).
//
// camera ctxmenu operations.
//
// Cameras are keyed by **name** at the Scene API level (`scene.{get,set,
// has,destroy}Camera(name)`), not by uid. The tree-row id for synthesised
// camera nodes is a small negative integer with no relation to the Camera
// object -- every worker service here takes `cameraName: string` from the
// renderer side instead of `nodeId: number`.
//
// UXP source for each handler:
//   - createCamera           -> workspace_panel.js  ws.createCamera
//                              (an existing name is overwritten, not refused)
//   - destroyCamera          -> workspace_panel.js  ws.destroyCamera
//   - renameCamera           -> workspace_panel.js  ws.onRenameCamera
//                              (atomic destroyCamera + setCamera since
//                               there is no name setter on a registered cam)
//   - applyCameraToView      -> workspace_panel.js  ws.loadCamImpl (visflags=false)
//   - saveViewToCamera       -> workspace_panel.js  ws.saveCamImpl (visflags=false)
//   - applyCameraWithVis     -> workspace_panel.js  ws.loadCamImpl (visflags=true)
//   - saveCameraWithVis      -> workspace_panel.js  ws.saveCamImpl (visflags=true)
//   - clearCameraVisFlags    -> workspace_panel.js  ws.onClearVisFlags

import { fail, failFrom, type Result } from '@renderer/worker/shared/result';
import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import type { Camera } from '@cuemol/core/src/wrappers/Camera';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { undoTxnResult } from '../withUndoTxn';
import { getSceneOrNull, getViewOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { withViewAnim } from '@renderer/worker/server/services/view/viewAnim';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { isReservedCameraName, RESERVED_CAMERA_ERROR } from './currentCam';

// --- helpers ---

function getCameraRef(scene: Scene, name: string): Camera | null {
    try { return (scene.getCameraRef(name) as Camera | null) ?? null; }
    catch { return null; }
}

// --- createCamera ---

export interface CreateCameraArgs {
    sceneId: number;
    viewId: number;
    /**
     * User-confirmed name. An empty name is rejected; an existing one is
     * OVERWRITTEN without asking, which is what UXP `ws.createCamera` does
     * (it calls `saveViewToCam` whatever the name, and `Scene::setCamera` is
     * an upsert). The overwrite keeps the old camera's source path and its
     * display slot, but not its visibility flags -- the view's camera has
     * none, and UXP loses them the same way.
     */
    name: string;
}

export type CreateCameraResult = Result<{
    /** True when a camera of that name already existed and was replaced. */
    overwritten: boolean;
}>;

export function createCamera(ctx: WorkerContext, args: CreateCameraArgs): CreateCameraResult {
    const trimmed = args.name.trim();
    if (trimmed.length === 0) return fail('the name is empty', 'invalid-args');
    if (isReservedCameraName(trimmed)) return fail(RESERVED_CAMERA_ERROR);
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');

    const overwritten = scene.hasCamera(trimmed);
    return undoTxnResult(scene, overwritten ? `Change camera ${trimmed}` : `Create camera: ${trimmed}`, () => {
        const ok = scene.saveViewToCam(args.viewId, trimmed);
        if (ok) recordOp(ctx, scene.uid, 'save_camera', { name: trimmed, withVisibility: null });
        return ok ? { ok: true, overwritten } : fail('the camera could not be saved', 'native');
    });
}

// --- destroyCamera ---

export interface DestroyCameraArgs {
    sceneId: number;
    name: string;
}

export type DestroyCameraResult = Result;

export function destroyCamera(ctx: WorkerContext, args: DestroyCameraArgs): DestroyCameraResult {
    if (isReservedCameraName(args.name)) return fail(RESERVED_CAMERA_ERROR);
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    if (!scene.hasCamera(args.name)) return fail(`no camera named "${args.name}"`, 'not-found');

    return undoTxnResult(scene, `Destroy camera: ${args.name}`, () => {
        const ok = scene.destroyCamera(args.name);
        if (ok) recordOp(ctx, scene.uid, 'delete_camera', { name: args.name });
        return ok ? { ok: true } : fail('the camera could not be deleted', 'native');
    });
}

// --- renameCamera ---
//
// UXP `onRenameCamera`: cameras have no in-place name setter once
// registered. The rename runs `destroyCamera(old) + setCamera(new, cam)`
// atomically in one undo txn, after rejecting a no-op or an already-taken
// destination name.

export interface RenameCameraArgs {
    sceneId: number;
    oldName: string;
    newName: string;
}

export type RenameCameraResult = Result;

export function renameCamera(ctx: WorkerContext, args: RenameCameraArgs): RenameCameraResult {
    const trimmed = args.newName.trim();
    if (trimmed.length === 0) return fail('the name is empty', 'invalid-args');
    if (trimmed === args.oldName) return fail('the name is unchanged', 'invalid-args');
    if (isReservedCameraName(trimmed) || isReservedCameraName(args.oldName)) {
        return fail(RESERVED_CAMERA_ERROR);
    }

    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    if (scene.hasCamera(trimmed)) return fail(`a camera named "${trimmed}" already exists`, 'invalid-args');
    const cam = getCameraRef(scene, args.oldName);
    if (!cam) return fail(`no camera named "${args.oldName}"`, 'not-found');

    return undoTxnResult(scene, `Rename camera ${args.oldName}`, () => {
        recordOp(ctx, scene.uid, 'rename_camera', { name: args.oldName, newName: trimmed });
        scene.destroyCamera(args.oldName);
        scene.setCamera(trimmed, cam);
        return { ok: true };
    });
}

// --- saveViewToCamera (Save from view) ---

export interface SaveViewToCameraArgs {
    sceneId: number;
    viewId: number;
    name: string;
    /** When true also calls `cam.saveVisSettings(scene)` (UXP "with vis flags"). */
    withVisFlags?: boolean;
}

export type SaveViewToCameraResult = Result;

export function saveViewToCamera(
    ctx: WorkerContext,
    args: SaveViewToCameraArgs,
): SaveViewToCameraResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');

    // Trimmed, as save_camera takes it, so the two save the same camera.
    const name = args.name.trim();
    if (name.length === 0) return fail('the name is empty', 'invalid-args');
    if (isReservedCameraName(name)) return fail(RESERVED_CAMERA_ERROR);

    return undoTxnResult(scene, `Change camera ${name}`, () => {
        recordOp(ctx, scene.uid, 'save_camera', {
            name,
            withVisibility: args.withVisFlags === true ? true : null,
        });
        if (!scene.saveViewToCam(args.viewId, name)) return fail('the camera could not be saved', 'native');
        if (args.withVisFlags) {
            const cam = getCameraRef(scene, name);
            cam?.saveVisSettings(scene);
        }
        return { ok: true };
    });
}

// --- applyCameraToView (Apply to view) ---
//
// UXP `loadCamImpl`. With visflags=true, the load-vis-settings step is
// wrapped in its own undo txn -- we mirror that even though it nests under
// the implicit outer "navigation" no-txn for symmetry with UXP.

export interface ApplyCameraToViewArgs {
    sceneId: number;
    viewId: number;
    name: string;
    withVisFlags?: boolean;
    /** Move the view as an animated transition (GUI callers). */
    animate?: boolean;
}

export type ApplyCameraToViewResult = Result;

export function applyCameraToView(
    ctx: WorkerContext,
    args: ApplyCameraToViewArgs,
): ApplyCameraToViewResult {
    // `__current` is always the live view, so applying it would only move
    // the view back to whenever it was last refreshed.
    if (isReservedCameraName(args.name)) return fail(RESERVED_CAMERA_ERROR);
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    if (!scene.hasCamera(args.name)) return fail(`no camera named "${args.name}"`, 'not-found');

    // The view-camera transfer itself isn't undoable in UXP (camera apply
    // is a navigation, not a scene mutation). Vis-settings apply is.
    try {
        const view = getViewOrNull(ctx, args.viewId);
        if (view) withViewAnim(ctx, view, args.animate, () => scene.loadViewFromCam(args.viewId, args.name));
        else scene.loadViewFromCam(args.viewId, args.name);
    }
    catch (e) { return failFrom(e); }

    if (args.withVisFlags) {
        const cam = getCameraRef(scene, args.name);
        if (cam && cam.vis_size > 0) {
            return undoTxnResult(scene, `Load camera ${args.name} settings`, () => {
                // Only this txn is recorded; apply_camera also moves the
                // view, as the call above did.
                recordOp(ctx, scene.uid, 'apply_camera', { name: args.name, withVisibility: true });
                cam.loadVisSettings(scene);
                return { ok: true };
            });
        }
    }
    return { ok: true };
}

// --- clearCameraVisFlags ---

export interface ClearCameraVisFlagsArgs {
    sceneId: number;
    name: string;
}

export type ClearCameraVisFlagsResult = Result;

export function clearCameraVisFlags(
    ctx: WorkerContext,
    args: ClearCameraVisFlagsArgs,
): ClearCameraVisFlagsResult {
    if (isReservedCameraName(args.name)) return fail(RESERVED_CAMERA_ERROR);
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const cam = getCameraRef(scene, args.name);
    if (!cam) return fail(`no camera named "${args.name}"`, 'not-found');
    if (cam.vis_size === 0) return fail(`"${args.name}" has no visibility flags`, 'invalid-args');

    return undoTxnResult(scene, `Clear visibility flags in ${args.name}`, () => {
        recordOp(ctx, scene.uid, 'clear_camera_visibility', { name: args.name });
        cam.clearVisSettings();
        return { ok: true };
    });
}

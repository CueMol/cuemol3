// Runs in Web Worker thread. Wrappers are sync (no await on C++ wrappers).
//
// camera file I/O.
//
// UXP source:
//   - loadCameraFromFile       -> workspace_panel.js  onCamLoadFile +
//                                  loadCamImpl (apply-to-view after load)
//   - saveCameraToFile (As)    -> workspace_panel.js  onCamSaveFileAs via
//                                  qm2_main.onSaveCamera -> scene.saveCameraTo
//   - saveCameraToCurrentSrc   -> workspace_panel.js  onCamSaveFile (uses
//                                  cam.src; caller falls back to save-as
//                                  when src is empty)
//   - reloadCameraFromSrc      -> workspace_panel.js  onCamReloadFile
//
// The renderer side owns the native file picker via the new
// DIALOG_CAMERA_OPEN / DIALOG_CAMERA_SAVE IPCs. The worker takes a
// resolved absolute path.

import { fail, failFrom, type Result } from '@renderer/worker/shared/result';
import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import type { Camera } from '@cuemol/core/src/wrappers/Camera';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { withUndoTxn } from '../withUndoTxn';
import { getSceneOrNull, getViewOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { withViewAnim } from '@renderer/worker/server/services/view/viewAnim';
import { safeRead } from '@renderer/worker/server/services/helpers/safeRead';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { isReservedCameraName, RESERVED_CAMERA_ERROR, syncCurrentCam } from './currentCam';

function getCameraRef(scene: Scene, name: string): Camera | null {
    return (safeRead(() => scene.getCameraRef(name) as Camera | null)) ?? null;
}

function uniqueCameraName(scene: Scene, base: string): string {
    if (!scene.hasCamera(base)) return base;
    for (let i = 1; i < 10000; i++) {
        const candidate = `copy${i}_${base}`;
        if (!scene.hasCamera(candidate)) return candidate;
    }
    return `${base}_${Date.now()}`;
}

// --- loadCameraFromFile ---

export interface LoadCameraFromFileArgs {
    sceneId: number;
    /** Active view uid -- UXP also calls loadViewFromCam after load. */
    viewId: number;
    path: string;
    /** Move the view to the loaded camera as an animated transition (GUI callers). */
    animate?: boolean;
}

export type LoadCameraFromFileResult = Result<{
    /** Final name after uniquification (UXP `copy{i}_<orig>` collision). */
    name: string;
}>;

export function loadCameraFromFile(
    ctx: WorkerContext,
    args: LoadCameraFromFileArgs,
): LoadCameraFromFileResult {
    if (args.path.length === 0) return fail('no file path given', 'invalid-args');
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');

    let cam: Camera | null;
    try { cam = scene.loadCamera(args.path) as Camera | null; }
    catch (e) { return failFrom(e); }
    if (!cam) return fail(`no camera could be read from ${args.path}`, 'io');

    const wanted = safeRead(() => cam!.name) ?? 'camera';
    const finalName = uniqueCameraName(scene, wanted);

    // One undo step for the load and its visibility flags, so the History
    // has one row that replays both.
    let ok = false;
    withUndoTxn(scene, `Load camera file ${finalName}`, () => {
        recordOp(ctx, scene.uid, 'load_camera_file', { path: args.path });
        scene.setCamera(finalName, cam);
        ok = true;
        // UXP loadCamImpl applies the loaded camera to the active view + loads
        // vis settings. We replicate the apply-to-view; vis flags apply only
        // when present (mirrors aVisflags=true branch).
        // No view: the camera is still registered (the apply is best effort).
        try {
            const view = getViewOrNull(ctx, args.viewId);
            if (view) withViewAnim(ctx, view, args.animate, () => scene.loadViewFromCam(args.viewId, finalName));
        } catch { /* ignore */ }
        try {
            const fresh = getCameraRef(scene, finalName);
            if (fresh && fresh.vis_size > 0) fresh.loadVisSettings(scene);
        } catch { /* ignore vis-flag apply errors */ }
    });
    if (!ok) return fail('the camera could not be added', 'native');
    return { ok: true, name: finalName };
}

// --- saveCameraToFile (Save As) ---

export interface SaveCameraToFileArgs {
    sceneId: number;
    /** Camera name -- cameras are keyed by name, not uid. */
    name: string;
    path: string;
    /**
     * The view `__current` is refreshed from before it is written; required
     * for that name, unused for any other.
     */
    viewId?: number;
}

export type SaveCameraToFileResult = Result;

export function saveCameraToFile(
    ctx: WorkerContext,
    args: SaveCameraToFileArgs,
): SaveCameraToFileResult {
    if (args.path.length === 0) return fail('no file path given', 'invalid-args');
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');

    // `__current` (Save Current View): refresh it from the view, then only
    // write the file. C++ leaves its source and the undo history alone, so
    // there is nothing to record and no transaction to open.
    if (isReservedCameraName(args.name)) {
        if (args.viewId === undefined) return fail('no view to save the current view from');
        if (!syncCurrentCam(scene, args.viewId)) return fail('the current view could not be read', 'native');
        try {
            return scene.saveCameraTo(args.name.trim(), args.path) ? { ok: true } : fail(`the camera could not be written to ${args.path}`, 'io');
        }
        catch (e) { return failFrom(e); }
    }

    let ok = false;
    // UXP wraps Save As in an undo txn because saveCameraTo updates
    // `Camera.src` as a side-effect. Match that.
    withUndoTxn(scene, "Change camera's source", () => {
        recordOp(ctx, scene.uid, 'save_camera_file', { name: args.name, path: args.path });
        ok = scene.saveCameraTo(args.name, args.path);
    });
    return ok ? { ok: true } : fail(`the camera could not be written to ${args.path}`, 'io');
}

// --- saveCameraToCurrentSrc ---

export interface SaveCameraToCurrentSrcArgs {
    sceneId: number;
    name: string;
}

export type SaveCameraToCurrentSrcResult = Result<{
    /** True if there was a src and we wrote to it; false -> caller does Save As. */
    saved: boolean;
}>;

export function saveCameraToCurrentSrc(
    ctx: WorkerContext,
    args: SaveCameraToCurrentSrcArgs,
): SaveCameraToCurrentSrcResult {
    if (isReservedCameraName(args.name)) return fail(RESERVED_CAMERA_ERROR);
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const cam = getCameraRef(scene, args.name);
    if (!cam) return fail(`no camera named "${args.name}"`, 'not-found');

    const src = safeRead(() => cam.src) ?? '';
    if (!src) return { ok: true, saved: false };

    let ok = false;
    withUndoTxn(scene, 'Save camera file', () => {
        recordOp(ctx, scene.uid, 'save_camera_file', { name: args.name, path: null });
        ok = scene.saveCameraTo(args.name, src);
    });
    return ok ? { ok: true, saved: true } : fail(`the camera could not be written to ${src}`, 'io');
}

// --- reloadCameraFromSrc ---
//
// UXP `onCamReloadFile`. Loads from cam.src and re-registers under the
// existing name (no uniquification -- we are overwriting).

export interface ReloadCameraFromSrcArgs {
    sceneId: number;
    name: string;
}

export type ReloadCameraFromSrcResult = Result;

export function reloadCameraFromSrc(
    ctx: WorkerContext,
    args: ReloadCameraFromSrcArgs,
): ReloadCameraFromSrcResult {
    if (isReservedCameraName(args.name)) return fail(RESERVED_CAMERA_ERROR);
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const cam = getCameraRef(scene, args.name);
    if (!cam) return fail(`no camera named "${args.name}"`, 'not-found');
    const src = safeRead(() => cam.src) ?? '';
    if (!src) return fail('the camera was not loaded from a file', 'invalid-args');

    let newcam: Camera | null;
    try { newcam = scene.loadCamera(src) as Camera | null; }
    catch (e) { return failFrom(e); }
    if (!newcam) return fail(`no camera could be read from ${src}`, 'io');

    withUndoTxn(scene, `Reload camera file ${args.name}`, () => {
        recordOp(ctx, scene.uid, 'reload_camera', { name: args.name });
        scene.setCamera(args.name, newcam);
    });
    return { ok: true };
}

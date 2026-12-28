// Runs in Web Worker thread. Wrappers are sync (no await on C++ wrappers).
//
// camera "Edit visibility flags" (UXP `tools/visflagset-edit-dlg`).
//
// A camera optionally captures a per-object / per-renderer visibility set
// (saved via `saveVisSettings`, applied via `loadVisSettings`). This service
// backs the editor dialog that lets the user pick, per scene element, whether
// the camera captures it (`include`) and the stored visibility (`visible`).
//
// Cameras are keyed by name at the Scene API level (see cameraOps.service).
import { fail, type Result } from '@renderer/worker/shared/result';
import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import type { Camera } from '@cuemol/core/src/wrappers/Camera';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { undoTxnResult } from '../withUndoTxn';
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { parseSceneTreeJSON, type SceneTreeNode } from '@renderer/worker/shared/sceneTreeTypes';
import { recordOp, recordedNodePath } from '@renderer/worker/server/actions/serviceOps';
import { isReservedCameraName, RESERVED_CAMERA_ERROR } from './currentCam';

/** One scene element (object / renderer) row in the vis-flags editor. */
export interface VisFlagEntry {
    /** C++ uid of the object or renderer. */
    tgtId: number;
    /** Display name. */
    tgtName: string;
    /** true for an Object, false for a renderer / renderer group. */
    isObj: boolean;
    /** Whether the camera captures this element's visibility. */
    included: boolean;
    /** Captured (or current, when not included) visibility state. */
    visible: boolean;
    /**
     * The element's visibility in the scene now. Capture takes it for every
     * row (`visible` keeps the stored value of an included row). Optional on
     * input: `setCameraVisFlags` reads only `included` / `visible`.
     */
    currentVisible?: boolean;
    /** Nesting under its object (0 for an object), for indenting the row. */
    depth?: number;
}

export interface GetCameraVisFlagsArgs {
    sceneId: number;
    cameraName: string;
}

export type GetCameraVisFlagsResult = Result<{
    entries: VisFlagEntry[];
}>;

export interface SetCameraVisFlagsArgs {
    sceneId: number;
    cameraName: string;
    entries: VisFlagEntry[];
}

export type SetCameraVisFlagsResult = Result;

/** One record of the camera's stored vis set (`getVisSetJSON` value shape). */
interface VisSetRecord {
    visible?: boolean;
}

function getCameraRef(scene: Scene, name: string): Camera | null {
    try {
        return (scene.getCameraRef(name) as Camera | null) ?? null;
    } catch {
        return null;
    }
}

interface VisTarget {
    id: number;
    name: string;
    isObj: boolean;
    visible: boolean;
    depth: number;
}

/** Collect every object / renderer / renderer-group node (the vis targets). */
function collectVisTargets(node: SceneTreeNode, out: VisTarget[], depth = 0): void {
    const isTarget = node.type === 'object' || node.type === 'renderer' || node.type === 'rendGroup';
    if (isTarget) {
        out.push({
            id: node.id,
            // An unnamed renderer (e.g. the selection one) shows its type.
            name: node.name !== '' ? node.name : `(${node.className})`,
            isObj: node.type === 'object',
            visible: node.visible,
            depth,
        });
    }
    const childDepth = isTarget ? depth + 1 : depth;
    for (const child of node.children ?? []) collectVisTargets(child, out, childDepth);
}

export function getCameraVisFlags(
    ctx: WorkerContext,
    args: GetCameraVisFlagsArgs,
): GetCameraVisFlagsResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const cam = getCameraRef(scene, args.cameraName);
    if (!cam) return fail(`no camera named "${args.cameraName}"`, 'not-found');

    // Stored set: { "<uid>": { uid, type, include, visible }, ... } ({} when empty).
    let stored: Record<string, VisSetRecord> = {};
    try {
        const json = cam.getVisSetJSON();
        if (json) stored = JSON.parse(json) as Record<string, VisSetRecord>;
    } catch {
        stored = {};
    }

    const tree = parseSceneTreeJSON(scene.getSceneDataJSON());
    const targets: VisTarget[] = [];
    if (tree) collectVisTargets(tree, targets);

    const entries: VisFlagEntry[] = targets.map((t) => {
        const rec = stored[String(t.id)];
        const included = rec !== undefined;
        return {
            tgtId: t.id,
            tgtName: t.name,
            isObj: t.isObj,
            included,
            // Captured visibility when included; the live flag otherwise.
            visible: included && typeof rec.visible === 'boolean' ? rec.visible : t.visible,
            currentVisible: t.visible,
            depth: t.depth,
        };
    });
    return { ok: true, entries };
}

export function setCameraVisFlags(
    ctx: WorkerContext,
    args: SetCameraVisFlagsArgs,
): SetCameraVisFlagsResult {
    // `__current` holds the view state only (C++ drops any flags given to it).
    if (isReservedCameraName(args.cameraName)) return fail(RESERVED_CAMERA_ERROR);
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const cam = getCameraRef(scene, args.cameraName);
    if (!cam) return fail(`no camera named "${args.cameraName}"`, 'not-found');

    // Rebuild the set from the dialog state: clear, then append the included
    // rows. The dialog lists every scene element, so a clear+rebuild yields
    // exactly the desired set (and drops stale uids for deleted elements).
    // Recorded by path (uids change on replay), with the type or uid where a
    // name is shared (recordedPath); not at all when a row names no node.
    const included = args.entries.filter((e) => e.included);
    const paths = included.map((e) => recordedNodePath(ctx, scene.uid, e.tgtId));
    return undoTxnResult(scene, `Edit visibility flags in ${args.cameraName}`, () => {
        if (paths.every((p) => p !== null)) {
            const entries = included.map((e, i) => `${e.visible ? 'on' : 'off'} ${paths[i]}`).join('; ');
            recordOp(ctx, scene.uid, 'set_camera_visibility', { name: args.cameraName, entries });
        }
        cam.clearVisSettings();
        for (const e of args.entries) {
            if (e.included) cam.visAppend(e.tgtId, e.visible, e.isObj);
        }
        return { ok: true };
    });
}

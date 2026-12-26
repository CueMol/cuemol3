// Runs in Web Worker thread. Wrappers are sync (no await on C++ wrappers).
//
// Phase: panel.workspace.ctxmenu.object -- "New Group..." item.
// Mirrors UXP `ws.onNewRendGrp` in `workspace_panel.js`: pick a unique
// `groupN` name (scene-wide), `obj.createRenderer('*group')`, assign the
// chosen name, all inside a "Create renderer group: <name>" undo txn.

import { fail, type Result } from '@renderer/worker/shared/result';
import type { Object as CueMolObject } from '@cuemol/core/src/wrappers/Object';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { withUndoTxn } from '../withUndoTxn';
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { asRendererOrNull } from '@renderer/worker/server/services/helpers/wrapperCast';

export interface CreateRendererGroupArgs {
    sceneId: number;
    objId: number;
    /**
     * Desired name. If omitted or blank, the service auto-generates
     * `group1`, `group2`, ... matching UXP `makeUniqName2` semantics.
     * If provided, the worker rejects the call when the name is already
     * taken scene-wide.
     */
    name?: string;
}

export type CreateRendererGroupResult = Result<{
    /** Uid of the new `*group` renderer on success. */
    newRendId?: number;
    /** Final resolved name (after auto-generation, if applicable). */
    newName?: string;
}>;

/** Pick `group1`, `group2`, ... -- UXP `makeUniqName2` starts at i=1. */
function uniqDefaultGroupName(exists: (name: string) => boolean): string {
    for (let i = 1; i < 10000; i++) {
        const candidate = `group${i}`;
        if (!exists(candidate)) return candidate;
    }
    return `group${Date.now()}`;
}

export function createRendererGroup(
    ctx: WorkerContext,
    args: CreateRendererGroupArgs,
): CreateRendererGroupResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const obj = scene.getObject(args.objId) as CueMolObject | null;
    if (!obj) return fail('object not found', 'not-found');

    // UXP `onNewRendGrp` uses scene-wide getRendByName for uniqueness so
    // group names don't collide with sibling renderers on other objects.
    const exists = (n: string): boolean => !!scene.getRendByName(n);

    const requested = (args.name ?? '').trim();
    let finalName: string;
    if (requested.length === 0) {
        finalName = uniqDefaultGroupName(exists);
    } else {
        if (exists(requested)) return fail(`a renderer named "${requested}" already exists`, 'invalid-args');
        finalName = requested;
    }

    let newRendId = -1;
    withUndoTxn(scene, `Create renderer group: ${finalName}`, () => {
        const rend = asRendererOrNull(obj.createRenderer('*group'));
        if (!rend) return;
        recordOp(ctx, scene.uid, 'create_group', { objId: args.objId, name: finalName }, ['objId']);
        try { rend.name = finalName; } catch { /* '*group' should accept name set */ }
        newRendId = (rend as unknown as { uid: number }).uid;
    });

    if (newRendId < 0) return fail('the renderer could not be created', 'native');
    return { ok: true, newRendId, newName: finalName };
}

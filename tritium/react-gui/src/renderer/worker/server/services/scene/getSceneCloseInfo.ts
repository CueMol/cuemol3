// Runs in Web Worker thread. Wrappers are sync (no await on C++ wrappers).
import { fail, type Result } from '@renderer/worker/shared/result';
import type { GUIView } from '@cuemol/core/src/wrappers/GUIView';
import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';

export interface GetSceneCloseInfoArgs {
    viewId: number;
}

export type GetSceneCloseInfoResult = Result<{
    modified: boolean;
    viewCount: number;
    sceneName: string;
    sceneId: number;
}>;

export function getSceneCloseInfo(ctx: WorkerContext, args: GetSceneCloseInfoArgs): GetSceneCloseInfoResult {
    const view = ctx.sceMgr.getView(args.viewId) as GUIView;
    if (!view) return fail('view not found', 'not-found');
    const scene = view.getScene() as Scene;
    if (!scene) return fail('scene not found', 'not-found');
    return {
        ok: true,
        modified: scene.modified,
        viewCount: scene.getViewCount(),
        sceneName: scene.name ?? '',
        sceneId: scene.uid,
    };
}

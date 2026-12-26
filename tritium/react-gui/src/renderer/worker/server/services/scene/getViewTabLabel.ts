// Runs in Web Worker thread. Wrappers are sync (no await on C++ wrappers).
import { fail, type Result } from '@renderer/worker/shared/result';
import type { GUIView } from '@cuemol/core/src/wrappers/GUIView';
import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { makeTabLabel } from '@renderer/worker/shared/tabLabel';

export interface GetViewTabLabelArgs {
    viewId: number;
}

export type GetViewTabLabelResult = Result<{
    /** `<scene name>:<view name>` (UXP makeTabLabel); empty when not found. */
    title: string;
    /** Owning scene uid, or -1 when the view is gone. */
    sceneId: number;
}>;

/**
 * Resolve the current tab label for a molview, used to refresh the tab strip
 * after the owning scene (or the view) is renamed by any UI. Mirrors UXP
 * `TabMolView.makeTabLabel(scID, vwID)`.
 */
export function getViewTabLabel(ctx: WorkerContext, args: GetViewTabLabelArgs): GetViewTabLabelResult {
    const view = ctx.sceMgr.getView(args.viewId) as GUIView;
    if (!view) return fail('view not found', 'not-found');
    const scene = view.getScene() as Scene;
    if (!scene) return fail('scene not found', 'not-found');
    return {
        ok: true,
        title: makeTabLabel(scene.name ?? '', view.name ?? ''),
        sceneId: scene.uid,
    };
}

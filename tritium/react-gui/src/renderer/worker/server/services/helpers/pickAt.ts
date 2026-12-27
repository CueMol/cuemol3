/**
 * @file worker/server/services/helpers/pickAt.ts
 * @description The hit test under a point of a view, for the services.
 *
 * The view answers in two steps (`hitTestRequest` / `hitTestResult`) because
 * the GPU pick reads texels back, and a backend may only deliver them once
 * the worker has returned to its event loop. A service therefore waits
 * between the steps, and other service calls can run while it does: one that
 * depends on being the latest (the hover) has to check that itself.
 */
import type { GUIView } from '@cuemol/core/src/wrappers/GUIView';
import type { HitTestResult } from '@renderer/types';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';

/** The hit at logical pixel (x, y) of the view, or null for a miss. */
export async function pickAt(
    ctx: WorkerContext, view: GUIView, x: number, y: number,
): Promise<HitTestResult | null> {
    const req = view.hitTestRequest(x, y);
    if (!req) return null;
    await ctx.svc.readbacksSettled();
    const sres = view.hitTestResult(req);
    if (!sres) return null;
    try {
        return JSON.parse(sres) as HitTestResult;
    } catch {
        return null;
    }
}
